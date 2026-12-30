import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { useAuth } from '../context/AuthContext';
import { Button, EmptyState, ErrorMsg } from '../lib/ui';
import { fetchAllInventoryRows } from '../lib/inventory';

const fieldClass = 'mt-1.5 w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-3 text-base text-stone-900 placeholder:text-stone-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100';

function ShoppingItem({ item, saving, onToggle, selecting, selected, onSelect }) {
  return (
    <li>
      <button type="button" aria-pressed={selecting ? selected : item.purchased} disabled={saving}
        aria-label={selecting ? `Selecionar ${item.name} para exclusão` : undefined}
        onClick={() => selecting ? onSelect(item.id) : onToggle(item)}
        className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60 ${
          item.purchased ? 'bg-stone-50 hover:bg-stone-100' : 'bg-white hover:bg-brand-50'
        }`}>
        <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 ${
          selecting
            ? selected ? 'border-red-700 bg-red-700 text-white' : 'border-stone-400 bg-white'
            : item.purchased ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400 bg-white'
        }`}>{(selecting ? selected : item.purchased) ? '✓' : ''}</span>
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
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [syncError, setSyncError] = useState('');
  const dialogRef = useRef(null);
  const busy = useRef(false);
  const loadRequest = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++loadRequest.current;
    try {
      const rows = await fetchAllInventoryRows(supabase, 'shopping_list_items',
        'id,name,quantity,place,purchased,created_at', ['created_at', 'id']);
      if (requestId !== loadRequest.current) return;
      setItems(rows);
      setError('');
    } catch (loadError) {
      console.error('Não foi possível carregar a lista de compras', loadError);
      if (requestId === loadRequest.current) {
        setError('Não foi possível sincronizar a lista de compras. Verifique a conexão e tente novamente.');
      }
    } finally {
      if (requestId === loadRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    load();
    const channel = supabase.channel('shopping-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_list_items' }, () => {
        if (active) load();
      })
      .subscribe((status, channelError) => {
        if (!active) return;
        const connected = status === 'SUBSCRIBED';
        setRealtimeConnected(connected);
        if (connected) {
          setSyncError('');
          load();
        } else if (channelError || ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          console.error('Realtime da lista de compras indisponível', { status, error: channelError });
          setSyncError('Conexão em tempo real indisponível. A lista será sincronizada automaticamente a cada 10 segundos.');
        }
      });
    return () => {
      active = false;
      loadRequest.current += 1;
      supabase.removeChannel(channel);
    };
  }, [load]);

  useEffect(() => {
    if (realtimeConnected) return;
    const interval = setInterval(load, 10000);
    return () => clearInterval(interval);
  }, [load, realtimeConnected]);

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
      const { error: insertError } = await supabase.from('shopping_list_items')
        .insert({ name: name.trim(), quantity: quantity.trim(), place: place.trim() })
        .select('id,name,quantity,place,purchased,created_at').single();
      if (insertError) throw insertError;
      setName('');
      setQuantity('');
      setPlace('');
      closeForm();
      await load();
    } catch (insertError) {
      console.error('Não foi possível adicionar o item', insertError);
      setFormError('Não foi possível confirmar a inclusão. Feche o formulário e confira a lista antes de tentar novamente.');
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
      const { error: updateError } = await supabase.from('shopping_list_items')
        .update({ purchased: !item.purchased }).eq('id', item.id)
        .select('id,name,quantity,place,purchased,created_at').single();
      if (updateError) throw updateError;
      await load();
    } catch (updateError) {
      console.error('Não foi possível atualizar o item', updateError);
      setError('Não foi possível confirmar a alteração. Use Tentar novamente para conferir a lista antes de repetir a marcação.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function toggleSelection(id) {
    setSelectedIds(current => current.includes(id) ? current.filter(selected => selected !== id) : [...current, id]);
  }

  function cancelSelection() {
    setSelecting(false);
    setSelectedIds([]);
  }

  async function deleteSelected() {
    const ids = (items || []).filter(item => selectedIds.includes(item.id)).map(item => item.id);
    if (busy.current || ids.length === 0) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const { data, error: deleteError } = await supabase.from('shopping_list_items')
        .delete().in('id', ids).select('id');
      if (deleteError) throw deleteError;
      cancelSelection();
      await load();
      if (data.length !== ids.length) {
        setError('Alguns itens selecionados não foram encontrados ou não puderam ser excluídos. Confira a lista.');
      }
    } catch (deleteError) {
      console.error('Não foi possível excluir os itens da lista de compras', deleteError);
      setError('Não foi possível confirmar a exclusão. Confira a lista antes de tentar novamente.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const pending = items?.filter(item => !item.purchased) ?? [];
  const purchased = items?.filter(item => item.purchased) ?? [];
  const selectedCount = items?.filter(item => selectedIds.includes(item.id)).length ?? 0;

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
        </div>
        <ErrorMsg message={error} />
        {error && <Button variant="secondary" size="sm" disabled={saving} onClick={load}>Tentar novamente</Button>}
        {syncError && <p role="status" className="text-sm text-stone-600">{syncError}</p>}
        {selecting && <p role="status" className="text-sm text-stone-600">Selecione os itens que deseja excluir.</p>}
        {loading ? <p role="status" className="text-sm text-stone-600">Carregando...</p> : items && (
          items.length === 0 ? <EmptyState message="Nenhum item na lista de compras." /> : (
            <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl border border-stone-200" aria-label="Pendentes primeiro, depois comprados">
              {[...pending, ...purchased].map(item => (
                <ShoppingItem key={item.id} item={item} saving={saving} onToggle={toggleItem}
                  selecting={selecting} selected={selectedIds.includes(item.id)} onSelect={toggleSelection} />
              ))}
            </ul>
          )
        )}
      </main>
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-3xl justify-end gap-2 px-4 sm:px-6">
        {selecting ? (
          <>
            <Button type="button" variant="secondary" className="pointer-events-auto min-h-12 bg-white shadow-lg"
              disabled={saving} onClick={cancelSelection}>Cancelar</Button>
            <Button type="button" variant="danger" className="pointer-events-auto min-h-12 shadow-lg"
              disabled={saving || selectedCount === 0} onClick={deleteSelected}>
              {saving ? 'Excluindo...' : `Excluir selecionados (${selectedCount})`}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="secondary" aria-label="Selecionar itens para excluir"
              className="pointer-events-auto min-h-12 min-w-12 bg-white shadow-lg"
              disabled={loading || saving || !items?.length} onClick={() => { setError(''); setSelecting(true); }}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6" />
              </svg>
            </Button>
            <Button type="button" aria-haspopup="dialog" className="pointer-events-auto min-h-12 gap-2 shadow-lg"
              disabled={loading || !items}
              onClick={() => { setFormError(''); setFormOpen(true); }}>
              <span aria-hidden="true" className="text-xl leading-none">+</span> Adicionar item
            </Button>
          </>
        )}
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
