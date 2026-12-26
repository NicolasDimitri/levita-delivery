import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { useAuth } from '../context/AuthContext';
import { Button, Card, EmptyState, ErrorMsg } from '../lib/ui';
import { fetchAllInventoryRows } from '../lib/inventory';

const fieldClass = 'mt-1 w-full rounded-xl border-2 border-gray-200 bg-white px-3 py-2.5 text-sm focus:border-brand-500 focus:outline-none';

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

  return (
    <div className="min-h-screen bg-gray-50 pb-12">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white shadow-sm">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div><p className="font-bold text-gray-800">Lista de compras</p><p className="text-xs text-gray-400">Olá, {profile.name}</p></div>
          <div className="flex items-center gap-3">
            <Link to="/admin" className="text-xs font-medium text-brand-600 hover:underline">← Pedidos</Link>
            <Button variant="ghost" onClick={signOut}>Sair</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 pt-5">
        <p className="text-sm text-gray-600">Toque em um item para marcar ou desmarcar como comprado.</p>
        <ErrorMsg message={error} />
        <Card>
          <h1 className="font-bold text-gray-800">Adicionar item</h1>
          <form onSubmit={addItem} className="mt-3 space-y-3">
            <label className="block text-sm font-medium text-gray-700">Item
              <input required maxLength={200} className={fieldClass} value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: Banana" />
            </label>
            <label className="block text-sm font-medium text-gray-700">Quantidade
              <input required maxLength={100} className={fieldClass} value={quantity} onChange={event => setQuantity(event.target.value)} placeholder="Ex.: 2 kg ou 3 unidades" />
            </label>
            <label className="block text-sm font-medium text-gray-700">Onde comprar
              <input required maxLength={200} className={fieldClass} value={place} onChange={event => setPlace(event.target.value)} placeholder="Ex.: Mercado, fornecedor, hortifruti ou loja de polpas" />
            </label>
            <Button type="submit" disabled={saving || loading || !items}>Adicionar à lista</Button>
          </form>
        </Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-bold text-gray-800">Itens para comprar</h2>
          <Button variant="secondary" size="sm" disabled={loading || saving} onClick={load}>Atualizar</Button>
        </div>
        {loading ? <p className="text-sm text-gray-500">Carregando...</p> : !items ? null : items.length === 0
          ? <EmptyState message="Nenhum item na lista de compras." />
          : <ul className="space-y-2">
            {items.map(item => (
              <li key={item.id}>
                <button type="button" aria-pressed={item.purchased} disabled={saving}
                  onClick={() => toggleItem(item)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-sm hover:bg-gray-50 disabled:opacity-60">
                  <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${item.purchased ? 'border-green-600 bg-green-600 text-white' : 'border-gray-300'}`}>{item.purchased ? '✓' : ''}</span>
                  <span className={`min-w-0 flex-1 ${item.purchased ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                    <span className="block break-words font-semibold">{item.name}</span>
                    <span className="block break-words text-sm">{item.quantity} · {item.place}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>}
      </main>
    </div>
  );
}
