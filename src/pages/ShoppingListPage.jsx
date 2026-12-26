import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { useAuth } from '../context/AuthContext';
import { Button, EmptyState, ErrorMsg } from '../lib/ui';
import { fetchAllInventoryRows } from '../lib/inventory';

const fieldClass = 'mt-1.5 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-3 text-base text-stone-900 placeholder:text-stone-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100';
const panelClass = 'rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6';

function ShoppingItem({ item, saving, onToggle }) {
  return (
    <li>
      <button type="button" aria-pressed={item.purchased} disabled={saving}
        onClick={() => onToggle(item)}
        className={`flex w-full items-start gap-3 rounded-2xl border px-3 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60 sm:px-4 ${
          item.purchased ? 'border-stone-200 bg-stone-50 hover:bg-stone-100' : 'border-stone-200 bg-white hover:border-brand-500 hover:bg-brand-50'
        }`}>
        <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 ${
          item.purchased ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400 bg-white'
        }`}>{item.purchased ? '✓' : ''}</span>
        <span className={`min-w-0 flex-1 ${item.purchased ? 'text-stone-500' : 'text-stone-900'}`}>
          <span className={`block break-words font-semibold ${item.purchased ? 'line-through' : ''}`}>{item.name}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className={`max-w-full break-words rounded-md px-2 py-0.5 font-semibold ${
              item.purchased ? 'bg-stone-200 line-through' : 'bg-brand-50 text-brand-700'
            }`}>{item.quantity}</span>
            <span aria-hidden="true" className="text-stone-500">·</span>
            <span className={`min-w-0 max-w-full break-words text-stone-600 ${item.purchased ? 'line-through' : ''}`}>{item.place}</span>
          </span>
        </span>
      </button>
    </li>
  );
}

export default function ShoppingListPage() {
  const { profile, signOut } = useAuth();
  const [items, setItems] = useState(null);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [place, setPlace] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await fetchAllInventoryRows(supabase, 'shopping_list_items',
        'id,name,quantity,place,purchased,created_at', ['created_at', 'id']);
      setItems(rows);
      setError('');
    } catch (loadError) {
      console.error('Não foi possível carregar a lista de compras', loadError);
      setError('Não foi possível carregar a lista de compras. Verifique a conexão e tente atualizar.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function addItem(event) {
    event.preventDefault();
    if (busy.current) return;
    if (!name.trim() || !quantity.trim() || !place.trim()) {
      setError('Informe o item, a quantidade e onde comprar.');
      return;
    }
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const { data, error: insertError } = await supabase.from('shopping_list_items')
        .insert({ name: name.trim(), quantity: quantity.trim(), place: place.trim() })
        .select('id,name,quantity,place,purchased,created_at').single();
      if (insertError) throw insertError;
      setItems(current => [...current, data]);
      setName('');
      setQuantity('');
      setPlace('');
    } catch (insertError) {
      console.error('Não foi possível adicionar o item', insertError);
      setError('Não foi possível confirmar a inclusão. Atualize a lista antes de tentar novamente.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function toggleItem(item) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const { data, error: updateError } = await supabase.from('shopping_list_items')
        .update({ purchased: !item.purchased }).eq('id', item.id)
        .select('id,name,quantity,place,purchased,created_at').single();
      if (updateError) throw updateError;
      setItems(current => current.map(existing => existing.id === item.id ? data : existing));
    } catch (updateError) {
      console.error('Não foi possível atualizar o item', updateError);
      setError('Não foi possível confirmar a alteração. Atualize a lista antes de tentar novamente.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const pending = items?.filter(item => !item.purchased) ?? [];
  const purchased = items?.filter(item => item.purchased) ?? [];

  return (
    <div className="min-h-screen bg-[#f6f5f2] pb-12">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/admin" className="rounded-xl px-2 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-100">← Voltar para Pedidos</Link>
          <div className="flex min-w-0 items-center gap-2 text-sm text-stone-600">
            <span className="truncate">{profile.name}</span>
            <Button variant="secondary" size="sm" onClick={signOut}>Sair</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 pt-5 sm:px-6 sm:pt-8">
        <section className="flex flex-col gap-5 rounded-3xl bg-[#17181c] p-5 text-white sm:flex-row sm:items-end sm:justify-between sm:p-8">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-[#ffb5a9]">Abastecimento</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Lista de compras</h1>
            <p className="mt-2 text-sm text-stone-300">Veja o que falta comprar e acompanhe os itens já comprados.</p>
          </div>
          {items && (
            <dl aria-live="polite" className="grid grid-cols-2 gap-2 sm:w-60 sm:shrink-0">
              <div className="rounded-2xl bg-white/10 px-4 py-3">
                <dt className="text-xs font-medium text-stone-300">Pendentes</dt>
                <dd className="mt-1 text-2xl font-bold tabular-nums">{pending.length}</dd>
              </div>
              <div className="rounded-2xl bg-white/10 px-4 py-3">
                <dt className="text-xs font-medium text-stone-300">Comprados</dt>
                <dd className="mt-1 text-2xl font-bold tabular-nums">{purchased.length}</dd>
              </div>
            </dl>
          )}
        </section>
        <ErrorMsg message={error} />
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <section className={panelClass} aria-labelledby="add-shopping-item">
            <h2 id="add-shopping-item" className="text-lg font-bold text-stone-900">Adicionar item</h2>
            <form onSubmit={addItem} className="mt-4 space-y-4">
              <label className="block text-sm font-semibold text-stone-700">Item
                <input required maxLength={200} className={fieldClass} value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: Banana" />
              </label>
              <label className="block text-sm font-semibold text-stone-700">Quantidade
                <input required maxLength={100} className={fieldClass} value={quantity} onChange={event => setQuantity(event.target.value)} placeholder="Ex.: 2 kg" />
              </label>
              <label className="block text-sm font-semibold text-stone-700">Onde comprar
                <input required maxLength={200} className={fieldClass} value={place} onChange={event => setPlace(event.target.value)} placeholder="Ex.: Hortifruti ou fornecedor" />
              </label>
              <Button className="w-full" variant="danger" type="submit" disabled={saving || loading || !items}>Adicionar à lista</Button>
            </form>
          </section>
          <section className={panelClass} aria-labelledby="shopping-items">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="shopping-items" className="text-lg font-bold text-stone-900">Itens da lista</h2>
                <p className="mt-1 text-sm text-stone-600">Toque em um item para marcar ou desmarcar a compra.</p>
              </div>
              <Button variant="secondary" size="sm" disabled={loading || saving} onClick={load}>Atualizar</Button>
            </div>
            {loading ? <p role="status" className="mt-4 text-sm text-stone-600">Carregando...</p> : items && (
              items.length === 0 ? <EmptyState message="Nenhum item na lista de compras." /> : (
                <ul className="mt-5 space-y-2" aria-label="Pendentes primeiro, depois comprados">
                  {[...pending, ...purchased].map(item => (
                    <ShoppingItem key={item.id} item={item} saving={saving} onToggle={toggleItem} />
                  ))}
                </ul>
              )
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
