import test from 'node:test';
import assert from 'node:assert/strict';
import { sealDeliveryToken, openDeliveryToken } from './deliveryConfirmationToken.js';

process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
process.env.DELIVERY_CONFIRMATION_SECRET = '01'.repeat(32);
const { createVerifyDeliveryHandler } = await import('../api/ifood/verify-delivery.js');
const { createOrderMetaHandler } = await import('../api/ifood/order-meta.js');

function response() {
  return {
    code: null, body: null, headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function request(body, token = 'driver-1') {
  return { method: 'POST', headers: { authorization: `Bearer ${token}` }, body };
}

function fakeDb() {
  const db = {
    order: {
      id: 'order-1', ifood_order_id: 'ifood-1', ifood_customer_id: 'customer-1',
      driver_id: 'driver-1', status: 'em_rota', fulfillment_type: 'delivery', customer_name: 'Cliente',
      latitude: -7.23, longitude: -35.87, route_latitude: null, route_longitude: null
    },
    customer: { ifood_customer_id: 'customer-1', ultimo_codigo_confirmacao: '4321', ultimo_codigo_confirmado_em: null },
    progress: null,
    history: null,
    writes: [],
    reads: [],
    admins: new Set(),
    fail: null,
    auth: { getUser: async jwt => ({ data: { user: jwt === 'invalid' ? null : { id: jwt } }, error: null }) },
    rpcCalls: [],
    async rpc(name, args) {
      this.rpcCalls.push(name);
      if (this.fail === `rpc:${name}`) {
        this.fail = null;
        return { data: null, error: { code: 'TEST_FAILURE', message: 'database failure' } };
      }
      const order = this.order;
      const active = order.delivery_verification_until && Date.parse(order.delivery_verification_until) > Date.now();
      if (name === 'claim_delivery_verification') {
        if (order.status !== 'em_rota') return { data: 'invalid_status', error: null };
        if (order.driver_id !== args.p_driver_id) return { data: 'driver_changed', error: null };
        if (this.progress) return { data: 'confirmed', error: null };
        if (active) return { data: 'busy', error: null };
        if (order.delivery_verification_token) return { data: 'uncertain', error: null };
        Object.assign(order, {
          delivery_verification_token: args.p_token,
          delivery_verification_driver_id: args.p_driver_id,
          delivery_verification_until: new Date(Date.now() + args.p_seconds * 1000).toISOString()
        });
        return { data: 'claimed', error: null };
      }
      const clear = () => Object.assign(order, {
        delivery_verification_token: null, delivery_verification_driver_id: null, delivery_verification_until: null
      });
      if (name === 'release_delivery_verification') {
        if (order.delivery_verification_token !== args.p_token) return { data: false, error: null };
        clear();
        return { data: true, error: null };
      }
      if (name === 'record_delivery_verification_receipt') {
        if (this.progress) return { data: 'confirmed', error: null };
        if (order.delivery_verification_token !== args.p_token || order.driver_id !== args.p_driver_id) {
          return { data: 'driver_changed', error: null };
        }
        this.writes.push({ table: 'delivery_confirmation_progress', op: 'rpc' });
        this.progress = {
          state: 'pending', lease_token: null, lease_until: null, last_error: null,
          order_id: args.p_order_id, driver_id: args.p_driver_id, receipt: args.p_receipt, confirmed_at: args.p_confirmed_at
        };
        clear();
        return { data: 'recorded', error: null };
      }
      throw new Error(`RPC inesperada ${name}`);
    },
    from(table) { return new Query(this, table); }
  };
  return db;
}

class Query {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.op = 'select';
    this.filters = [];
    this.orFilter = null;
    this.returning = false;
  }
  select() { this.returning = true; return this; }
  update(values) { this.op = 'update'; this.values = values; return this; }
  upsert(values) { this.op = 'upsert'; this.values = values; return this; }
  eq(key, value) { this.filters.push([key, value]); return this; }
  is(key, value) { return this.eq(key, value); }
  or(value) { this.orFilter = value; return this; }
  single() { return this.execute(); }
  maybeSingle() { return this.execute(); }
  then(resolve, reject) { return this.execute().then(resolve, reject); }

  async execute() {
    const db = this.db;
    if (this.op === 'select') db.reads.push(this.table);
    if (db.fail === `${this.table}:${this.op}`) {
      db.fail = null;
      return { data: null, error: { code: 'TEST_FAILURE', message: 'database failure' } };
    }
    let row = this.table === 'orders' ? db.order
      : this.table === 'clientes' ? db.customer
        : this.table === 'delivery_confirmation_progress' ? db.progress
          : this.table === 'delivery_history' ? db.history : null;
    if (this.table === 'profiles') {
      const id = this.filters.find(([key]) => key === 'id')?.[1];
      return { data: db.admins.has(id) ? { role: 'admin' } : { role: 'driver', driver_approved: !db.pending }, error: null };
    }
    if (this.op === 'upsert') {
      db.writes.push({ table: this.table, op: this.op });
      if (!db.progress) db.progress = { state: 'pending', lease_token: null, lease_until: null, last_error: null, ...this.values };
      return { data: null, error: null };
    }
    const matches = row && this.filters.every(([key, value]) => {
      if (key === 'orders.driver_id') return db.order.driver_id === value;
      return row[key] === value;
    });
    let matchesOr = true;
    if (matches && this.orFilter?.startsWith('lease_until.')) {
      const time = this.orFilter.split('lease_until.lt.')[1];
      matchesOr = !row.lease_until || Date.parse(row.lease_until) < Date.parse(time);
    } else if (matches && this.orFilter?.startsWith('ultimo_codigo_confirmado_em.')) {
      const time = this.orFilter.split('ultimo_codigo_confirmado_em.lte.')[1];
      matchesOr = !row.ultimo_codigo_confirmado_em || Date.parse(row.ultimo_codigo_confirmado_em) <= Date.parse(time);
    }
    if (!matches || !matchesOr) {
      return { data: this.table === 'delivery_confirmation_progress' && this.filters.some(([key]) => key === 'orders.driver_id') ? [] : null, error: null };
    }
    if (this.op === 'update') {
      db.writes.push({ table: this.table, op: this.op });
      Object.assign(row, this.values);
    }
    if (!this.returning) return { data: null, error: null };
    if (this.table === 'orders') {
      return { data: { ...row, delivery_confirmation_progress: db.progress ? { state: db.progress.state, driver_id: db.progress.driver_id } : null }, error: null };
    }
    if (this.table === 'delivery_confirmation_progress' && this.filters.some(([key]) => key === 'orders.driver_id')) {
      return { data: [{ order_id: row.order_id, orders: { ...db.order } }], error: null };
    }
    return { data: { ...row }, error: null };
  }
}

function fixture({ verify = async () => ({ valid: true }), earnings = async () => ({ pending: false }) } = {}) {
  const db = fakeDb();
  const tasks = [];
  let verifyCalls = 0;
  const handler = createVerifyDeliveryHandler({
    db,
    verifyCode: async (...args) => { verifyCalls++; return verify(...args); },
    recordEarnings: earnings,
    scheduleBackground: promise => tasks.push(promise)
  });
  async function send(body, token) {
    const res = response();
    await handler(request({ orderId: db.order.id, ...body }, token), res);
    return res;
  }
  async function drain() {
    await Promise.all(tasks.splice(0));
  }
  return { db, send, drain, tasks, get verifyCalls() { return verifyCalls; } };
}

test('credenciais são cifradas, autenticadas, vinculadas ao propósito e expiram', () => {
  const token = sealDeliveryToken({ orderId: 'order-1', code: '9876' }, 'stored-code', 60000);
  assert.equal(openDeliveryToken(token, 'stored-code').code, '9876');
  assert.throws(() => openDeliveryToken(token, 'receipt'));
  const parts = token.split('.');
  parts[2] = `${parts[2][0] === 'A' ? 'B' : 'A'}${parts[2].slice(1)}`;
  assert.throws(() => openDeliveryToken(parts.join('.'), 'stored-code'));
  assert.throws(() => openDeliveryToken(sealDeliveryToken({}, 'stored-code', -1), 'stored-code'));
  const secret = process.env.DELIVERY_CONFIRMATION_SECRET;
  process.env.DELIVERY_CONFIRMATION_SECRET = '02'.repeat(32);
  assert.throws(() => openDeliveryToken(token, 'stored-code'));
  process.env.DELIVERY_CONFIRMATION_SECRET = secret;
});

test('cadastro pendente não lê credenciais, lista ou confirma', async () => {
  const f = fixture();
  f.db.pending = true;
  for (const action of ['list', 'status', 'verify', 'finalize']) {
    assert.equal((await f.send({ action, code: '1234' })).code, 403);
  }
  const res = response();
  await createOrderMetaHandler({ db: f.db })({ ...request({}), method: 'GET', query: { orderId: f.db.order.id } }, res);
  assert.equal(res.code, 403);
  assert.equal(f.verifyCalls, 0);
  assert.ok(f.db.reads.every(table => table === 'profiles'));
});

test('resposta rápida grava só o comprovante sob reserva e não finaliza no mesmo pedido', async () => {
  const f = fixture();
  const res = await f.send({ code: '1234' });
  assert.equal(res.code, 200);
  assert.equal(res.body.valid, true);
  assert.equal(res.body.state, 'running');
  assert.notEqual(res.body.receipt, '1234');
  assert.equal(f.tasks.length, 0);
  assert.deepEqual(f.db.writes, [{ table: 'delivery_confirmation_progress', op: 'rpc' }]);
  assert.deepEqual(f.db.rpcCalls, ['claim_delivery_verification', 'record_delivery_verification_receipt']);
  assert.equal(f.db.order.status, 'em_rota');
  assert.equal(f.db.order.delivery_verification_until, null);
});

test('código inválido libera a reserva e não inicia finalização', async () => {
  const f = fixture({ verify: async () => ({ valid: false }) });
  const res = await f.send({ code: '1234' });
  assert.deepEqual(res.body, { valid: false });
  assert.equal(f.tasks.length, 0);
  assert.deepEqual(f.db.writes, []);
  assert.deepEqual(f.db.rpcCalls, ['claim_delivery_verification', 'release_delivery_verification']);
  assert.equal(f.db.order.delivery_verification_until, null);
});

test('reatribuição durante a chamada ao iFood não grava comprovante para o novo entregador', async () => {
  const f = fixture({
    verify: async () => {
      // Simula a reserva expirada e reatribuição concluída enquanto o iFood respondia.
      f.db.order.driver_id = 'driver-2';
      f.db.order.delivery_verification_until = '2000-01-01T00:00:00Z';
      return { valid: true };
    }
  });
  const res = await f.send({ code: '1234' });
  assert.equal(res.code, 409);
  assert.equal(res.body.accepted, true);
  assert.equal(f.db.progress, null);
  assert.equal(f.tasks.length, 0);
});

test('comprovante não salvo não restaura confirmação após reatribuição', async () => {
  const f = fixture();
  f.db.fail = 'rpc:record_delivery_verification_receipt';
  const verified = await f.send({ code: '1234' });
  f.db.order.delivery_verification_until = '2000-01-01T00:00:00Z';
  const rpc = f.db.rpc.bind(f.db);
  f.db.rpc = (name, args) => {
    if (name === 'record_delivery_verification_receipt') f.db.order.driver_id = 'driver-2';
    return rpc(name, args);
  };
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  assert.equal(f.db.progress, null);
  assert.ok(f.db.order.delivery_verification_token);
  assert.equal(f.verifyCalls, 1);
});

test('segunda verificação simultânea do mesmo pedido não chama o iFood', async () => {
  let release;
  const f = fixture({ verify: () => new Promise(resolve => { release = resolve; }) });
  const first = f.send({ code: '1234' });
  await new Promise(resolve => setImmediate(resolve));
  const second = await f.send({ code: '1234' });
  assert.equal(second.code, 409);
  assert.equal(second.body.state, 'verifying');
  assert.equal(f.verifyCalls, 1);
  release({ valid: true });
  assert.equal((await first).body.valid, true);
});

test('código salvo é carregado antecipadamente e credencial não vale para outro usuário ou pedido', async () => {
  const f = fixture({ verify: async (_orderId, code) => {
    assert.equal(code, '4321');
    return { valid: true };
  } });
  const meta = createOrderMetaHandler({ db: f.db });
  const res = response();
  await meta({ method: 'GET', headers: { authorization: 'Bearer driver-1' }, query: { orderId: 'order-1' } }, res);
  assert.equal(res.body.hasStoredCode, true);
  assert.notEqual(res.body.storedCodeCredential, '4321');
  f.db.reads = [];
  const wrongUser = await f.send({ useStoredCode: true, storedCodeCredential: res.body.storedCodeCredential }, 'other-driver');
  assert.equal(wrongUser.code, 403);
  const wrongOrderToken = sealDeliveryToken({
    orderId: 'other-order', requesterId: 'driver-1', driverId: 'driver-1', customerId: 'customer-1', code: '4321'
  }, 'stored-code', 60000);
  assert.equal((await f.send({ useStoredCode: true, storedCodeCredential: wrongOrderToken })).code, 403);
  const valid = await f.send({ useStoredCode: true, storedCodeCredential: res.body.storedCodeCredential });
  assert.equal(valid.body.valid, true);
  assert.equal(f.verifyCalls, 1);
  assert.ok(!f.db.reads.includes('clientes'));
});

test('credencial salva expirada informa atualização sem consultar iFood', async () => {
  const f = fixture();
  const expired = sealDeliveryToken({
    orderId: 'order-1', requesterId: 'driver-1', driverId: 'driver-1', customerId: 'customer-1', code: '4321'
  }, 'stored-code', -1);
  const result = await f.send({ useStoredCode: true, storedCodeCredential: expired });
  assert.equal(result.code, 400);
  assert.equal(result.body.errorCode, 'STORED_CODE_CREDENTIAL_INVALID');
  assert.equal(f.verifyCalls, 0);
});

test('ORS pendente conclui a confirmação sem retentativa e mantém a entrega no histórico', async () => {
  let attempts = 0;
  const f = fixture({ earnings: async () => ({ pending: ++attempts === 1 }) });
  const verified = await f.send({ code: '1234' });
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  assert.equal(f.db.progress.state, 'complete');
  assert.equal((await f.send({ action: 'status' })).body.state, 'complete');
  assert.equal(f.db.order.status, 'entregue');
  assert.equal(f.db.customer.ultimo_codigo_confirmacao, '1234');
  await f.send({ action: 'finalize' });
  await f.drain();
  assert.equal((await f.send({ action: 'status' })).body.state, 'complete');
  assert.equal(attempts, 1);
  assert.equal(f.verifyCalls, 1);
});

test('progresso antigo com erro ORS é concluído sem recalcular e sem reenviar ao iFood', async () => {
  let earningsCalls = 0;
  const f = fixture({ earnings: async () => { earningsCalls++; return { pending: true }; } });
  const verified = await f.send({ code: '1234' });
  f.db.progress = {
    state: 'pending', lease_token: null, lease_until: null, last_error: 'Falha ao finalizar entrega',
    order_id: 'order-1', driver_id: 'driver-1', receipt: verified.body.receipt, confirmed_at: new Date().toISOString()
  };
  f.db.history = { order_id: 'order-1', driver_id: 'driver-1', valor_entrega: null, route_error: 'ORS indisponível' };
  await f.send({ action: 'finalize' });
  await f.drain();
  assert.equal(f.db.progress.state, 'complete');
  assert.equal(earningsCalls, 0);
  assert.equal(f.verifyCalls, 1);
});

test('confirmação já concluída é reaproveitada sem nova chamada ao iFood', async () => {
  const f = fixture({ earnings: async () => ({ pending: true }) });
  const verified = await f.send({ code: '1234' });
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  const repeat = await f.send({ code: '0000' });
  assert.deepEqual(repeat.body, { valid: true, state: 'complete' });
  assert.equal(f.verifyCalls, 1);
});

test('retoma após expiração de processamento interrompido', async () => {
  const f = fixture();
  const verified = await f.send({ code: '1234' });
  f.db.fail = 'orders:update';
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  f.db.progress.lease_until = '2000-01-01T00:00:00.000Z';
  f.db.progress.lease_token = 'old-lease';
  assert.equal((await f.send({ action: 'status' })).body.state, 'failed');
  await f.send({ action: 'finalize' });
  await f.drain();
  assert.equal(f.db.progress.state, 'complete');
  assert.equal(f.verifyCalls, 1);
});

test('webhook que conclui primeiro e tentativas concorrentes não duplicam o trabalho de repasse', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let earningsCalls = 0;
  const f = fixture({ earnings: async () => { earningsCalls++; await gate; return { pending: false }; } });
  const verified = await f.send({ code: '1234' });
  f.db.order.status = 'entregue';
  f.db.order.delivered_at = '2026-01-01T00:00:00Z';
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(earningsCalls, 1);
  release();
  await f.drain();
  assert.equal(f.db.progress.state, 'complete');
  assert.equal(f.db.order.delivered_at, '2026-01-01T00:00:00Z');
  assert.equal(f.db.order.delivery_code_confirmado, '1234');
});

test('falha inicial ao salvar permite tentar com comprovante sem nova chamada ao iFood', async () => {
  const f = fixture();
  f.db.fail = 'rpc:record_delivery_verification_receipt';
  const verified = await f.send({ code: '1234' });
  assert.equal(verified.body.recorded, false);
  assert.equal(f.db.progress, null);
  f.db.fail = 'rpc:record_delivery_verification_receipt';
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  assert.equal((await f.send({ action: 'status' })).body.state, 'verifying');
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  assert.equal(f.db.progress.state, 'complete');
  assert.equal(f.verifyCalls, 1);
});

test('falha na gravação do pedido ou cliente preserva o progresso para retentativa', async () => {
  for (const failedWrite of ['orders:update', 'clientes:update']) {
    const f = fixture();
    const verified = await f.send({ code: '1234' });
    f.db.fail = failedWrite;
    await f.send({ action: 'finalize', receipt: verified.body.receipt });
    await f.drain();
    assert.equal((await f.send({ action: 'status' })).body.state, 'failed');
    await f.send({ action: 'finalize' });
    await f.drain();
    assert.equal((await f.send({ action: 'status' })).body.state, 'complete');
    assert.equal(f.verifyCalls, 1);
  }
});

test('confirmação salva de código pré-carregado não cria pendência de finalização para o entregador', async () => {
  const f = fixture({ earnings: async () => ({ pending: true }) });
  const meta = createOrderMetaHandler({ db: f.db });
  const res = response();
  await meta({ method: 'GET', headers: { authorization: 'Bearer driver-1' }, query: { orderId: 'order-1' } }, res);
  const verified = await f.send({ useStoredCode: true, storedCodeCredential: res.body.storedCodeCredential });
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  assert.equal((await f.send({ action: 'status' })).body.state, 'complete');
  const list = await f.send({ action: 'list' });
  assert.deepEqual(list.body.pending, []);
  assert.equal(f.verifyCalls, 1);
});

test('código de outro cliente não sobrescreve uma confirmação mais recente', async () => {
  const f = fixture();
  const verified = await f.send({ code: '1234' });
  f.db.customer.ultimo_codigo_confirmacao = '9999';
  f.db.customer.ultimo_codigo_confirmado_em = '2999-01-01T00:00:00.000Z';
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  assert.equal(f.db.customer.ultimo_codigo_confirmacao, '9999');
  assert.equal(f.db.progress.state, 'complete');
});

test('comprovante forjado ou de outro pedido não permite finalizar', async () => {
  const f = fixture();
  await f.send({ action: 'finalize', receipt: 'forged' });
  await f.drain();
  assert.equal(f.db.progress, null);
  const wrong = sealDeliveryToken({
    orderId: 'other-order', ifoodOrderId: 'ifood-1', driverId: 'driver-1',
    customerId: 'customer-1', requesterId: 'driver-1', code: '1234', confirmedAt: new Date().toISOString()
  }, 'receipt', 60000);
  await f.send({ action: 'finalize', receipt: wrong });
  await f.drain();
  assert.equal(f.db.progress, null);
  const valid = await f.send({ code: '1234' });
  assert.equal(f.db.progress.driver_id, 'driver-1');
  f.db.admins.add('admin');
  // O comprovante já está gravado sob a reserva do entregador; o administrador apenas conclui.
  await f.send({ action: 'finalize', receipt: valid.body.receipt }, 'admin');
  await f.drain();
  assert.equal(f.db.progress.state, 'complete');
  assert.equal(f.verifyCalls, 1);
});

test('autenticação, propriedade e estado são verificados antes de chamar o iFood', async () => {
  const f = fixture();
  assert.equal((await f.send({ code: '1234' }, 'invalid')).code, 401);
  assert.equal((await f.send({ code: '1234' }, 'other-driver')).code, 403);
  assert.equal((await f.send({ action: 'status' }, 'other-driver')).code, 403);
  f.db.order.status = 'cancelado';
  assert.equal((await f.send({ code: '1234' })).code, 409);
  assert.equal(f.verifyCalls, 0);
});

test('administrador pode confirmar, mas credencial salva continua vinculada ao usuário', async () => {
  const f = fixture();
  f.db.admins.add('admin');
  const meta = createOrderMetaHandler({ db: f.db });
  const res = response();
  await meta({ method: 'GET', headers: { authorization: 'Bearer admin' }, query: { orderId: 'order-1' } }, res);
  assert.equal((await f.send({ useStoredCode: true, storedCodeCredential: res.body.storedCodeCredential })).code, 403);
  assert.equal((await f.send({ useStoredCode: true, storedCodeCredential: res.body.storedCodeCredential }, 'admin')).body.valid, true);
});

test('erro de comunicação com iFood é incerto, mantém a reserva e não é repetido automaticamente', async () => {
  const f = fixture({ verify: async () => { throw new Error('timeout'); } });
  const result = await f.send({ code: '1234' });
  assert.equal(result.code, 502);
  assert.equal(result.body.uncertain, true);
  assert.equal(f.verifyCalls, 1);
  assert.equal(f.tasks.length, 0);
  assert.equal((await f.send({ action: 'status' })).body.state, 'verifying');
  assert.equal((await f.send({ code: '1234' })).code, 409);
  assert.equal(f.verifyCalls, 1);
  f.db.order.status = 'entregue';
  assert.equal((await f.send({ action: 'status' })).body.state, 'verifying');
  f.db.order.delivery_verification_until = '2000-01-01T00:00:00Z';
  assert.equal((await f.send({ action: 'status' })).body.state, 'uncertain');
  f.db.order.status = 'em_rota';
  assert.equal((await f.send({ code: '1234' })).body.state, 'uncertain');
  assert.equal(f.verifyCalls, 1);
});

test('resposta sem validade booleana não é tratada como código confirmado', async () => {
  for (const result of [{}, { valid: 'false' }, null]) {
    const f = fixture({ verify: async () => result });
    const response = await f.send({ code: '1234' });
    assert.equal(response.code, 502);
    assert.equal(response.body.uncertain, true);
    assert.equal(f.tasks.length, 0);
  }
});

test('mudança do entregador impede consultar ou finalizar progresso antigo', async () => {
  const f = fixture({ earnings: async () => ({ pending: true }) });
  const verified = await f.send({ code: '1234' });
  await f.send({ action: 'finalize', receipt: verified.body.receipt });
  await f.drain();
  f.db.order.driver_id = 'new-driver';
  assert.equal((await f.send({ action: 'status' }, 'driver-1')).code, 403);
  assert.equal((await f.send({ action: 'status' }, 'new-driver')).code, 409);
  assert.equal((await f.send({ action: 'finalize' }, 'new-driver')).code, 409);
  assert.equal(f.verifyCalls, 1);
});
