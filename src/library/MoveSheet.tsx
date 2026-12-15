import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  open: boolean;
  collections: readonly string[];
  onMove(collection: string): void;
  onClose(): void;
}

// "Move to collection" bottom sheet, a native <dialog>.
export function MoveSheet({ open, collections, onMove, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState('Inbox');
  const [newName, setNewName] = useState('');

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setChoice(collections[0] || 'Inbox');
      setNewName('');
      element.showModal();
    } else if (!open && element.open) element.close();
  }, [open]); // reset only when opening

  return createPortal(
    <dialog className="move-sheet" id="moveDialog" ref={dialog} onClose={onClose}>
      <form method="dialog" onSubmit={event => event.preventDefault()}>
        <div className="sheet-grip" aria-hidden="true" />
        <h2>Move to collection</h2>
        <label className="label" htmlFor="moveCollectionSelect">Collection</label>
        <select id="moveCollectionSelect" value={choice} onChange={event => setChoice(event.target.value)}>
          {collections.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <label className="label" htmlFor="newCollectionName">Or create a new one</label>
        <input id="newCollectionName" type="text" maxLength={32} placeholder="e.g. Podcast ideas" value={newName} onChange={event => setNewName(event.target.value)} />
        <div className="two-buttons">
          <button className="btn btn-secondary btn-lg" type="button" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary btn-lg" type="button" onClick={() => onMove(newName.trim() || choice)}>Move</button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
