import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { useAuth } from '../context/AuthContext';
import { Button, EmptyState, ErrorMsg } from '../lib/ui';
import { fetchAllInventoryRows } from '../lib/inventory';

const fieldClass = 'mt-1.5 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-3 text-base text-stone-900 placeholder:text-stone-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100';

function ShoppingItem({ item, saving, onToggle }) {
  return (
    <li>
      <button type="button" aria-pressed={item.purchased} disabled={saving}
        onClick={() => onToggle(item)}
        className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60 ${
          item.purchased ? 'bg-stone-50 hover:bg-stone-100' : 'bg-white hover:bg-brand-50'
        }`}>
        <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 ${
          item.purchased ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400 bg-white'
        }`}>{item.purchased ? '✓' : ''}</span>
        <span className={`min-w-0 flex-1 ${item.purchased ? 'text-stone-500' : 'text-stone-900'}`}>
          <span className={`block break-words font-semibold ${item.purchased ? 'line-through' : ''}`}>{item.name}</span>
          <span className={`mt-0.5 block break-words text-sm text-stone-600 ${item.purchased ? 'line-through' : ''}`}>
            {item.quantity} · {item.place}
          </span>
        </span>
      </button>
    </li>
  );
}

export default function ShoppingListPage() {
  const { signOut } = useAuth();
  const [items, setItems] = useState(null);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [place, setPlace] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const dialogRef = useRef(null);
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

  useEffect(() => {
    if (!formOpen) return;
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [formOpen]);

  function closeForm() {
    dialogRef.current.close();
    setFormOpen(false);
  }

  async function addItem(event) {
    event.preventDefault();
    if (busy.current) return;
    if (!name.trim() || !quantity.trim() || !place.trim()) {
      setFormError('Informe o item, a quantidade e onde comprar.');
      return;
    }
    busy.current = true;
    setSaving(true);
    setFormError('');
    try {
      const { data, error: insertError } = await supabase.from('shopping_list_items')
        .insert({ name: name.trim(), quantity: quantity.trim(), place: place.trim() })
        .select('id,name,quantity,place,purchased,created_at').single();
      if (insertError) throw insertError;
      setItems(current => [...current, data]);
      setName('');
      setQuantity('');
      setPlace('');
      closeForm();
    } catch (insertError) {
      console.error('Não foi possível adicionar o item', insertError);
      setFormError('Não foi possível confirmar a inclusão. Feche o formulário e atualize a lista antes de tentar novamente.');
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
    <div className="min-h-screen bg-[#f6f5f2] pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/admin" className="rounded-xl px-2 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-100">← Pedidos</Link>
          <Button variant="secondary" size="sm" onClick={signOut}>Sair</Button>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 pt-5 sm:px-6 sm:pt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">Lista de compras</h1>
          <Button variant="secondary" size="sm" disabled={loading || saving} onClick={load}>Atualizar</Button>
        </div>
        <ErrorMsg message={error} />
        {loading ? <p role="status" className="text-sm text-stone-600">Carregando...</p> : items && (
          items.length === 0 ? <EmptyState message="Nenhum item na lista de compras." /> : (
            <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl border border-stone-200" aria-label="Pendentes primeiro, depois comprados">
              {[...pending, ...purchased].map(item => (
                <ShoppingItem key={item.id} item={item} saving={saving} onToggle={toggleItem} />
              ))}
            </ul>
          )
        )}
      </main>
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-3xl justify-end px-4 sm:px-6">
        <Button type="button" aria-haspopup="dialog" className="pointer-events-auto min-h-12 gap-2 shadow-lg"
          disabled={loading || (saving && !formOpen) || !items}
          onClick={() => { setFormError(''); setFormOpen(true); }}>
          <span aria-hidden="true" className="text-xl leading-none">+</span> Adicionar item
        </Button>
      </div>
      {formOpen && (
        <dialog ref={dialogRef} aria-labelledby="add-shopping-item"
          onCancel={event => { event.preventDefault(); if (!busy.current) closeForm(); }}
          className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto h-fit max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-stone-900 shadow-xl backdrop:bg-black/40 sm:inset-0 sm:m-auto sm:rounded-2xl sm:p-6">
          <h2 id="add-shopping-item" className="text-lg font-bold">Adicionar item</h2>
          <form onSubmit={addItem} className="mt-4 space-y-4">
            <fieldset disabled={saving} className="min-w-0 space-y-4">
              <label className="block text-sm font-semibold text-stone-700">Item
                <input required maxLength={200} className={fieldClass} value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: Banana" />
              </label>
              <label className="block text-sm font-semibold text-stone-700">Quantidade
                <input required maxLength={100} className={fieldClass} value={quantity} onChange={event => setQuantity(event.target.value)} placeholder="Ex.: 2 kg" />
              </label>
              <label className="block text-sm font-semibold text-stone-700">Onde comprar
                <input required maxLength={200} className={fieldClass} value={place} onChange={event => setPlace(event.target.value)} placeholder="Ex.: Hortifruti ou fornecedor" />
              </label>
            </fieldset>
            <ErrorMsg message={formError} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={saving} onClick={closeForm}>Cancelar</Button>
              <Button type="submit" disabled={saving}>{saving ? 'Salvando...' : 'Adicionar à lista'}</Button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}
