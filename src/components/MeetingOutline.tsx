import React, { useState } from 'react';
import type { MeetingState } from '../shared/meetingSchema';
import type { MeetingEdit, MeetingEditHandler } from './meetingTypes';
import { addNode, editNode, deleteNode, moveNode, placeBeside } from '../shared/mapEdits.js';

export default function MeetingOutline({
  state, onEdit, onRejected
}: {
  state: MeetingState;
  onEdit?: MeetingEditHandler;
  onRejected?: (id: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const apply = (id: string | null, edit: MeetingEdit) => { try { onEdit?.(edit); setError(null); } catch (cause: unknown) { if (id) onRejected?.(id); setError(cause instanceof Error ? cause.message : String(cause)); } };
  const branch = (parent: string | null): React.ReactNode => <ul>{state.nodes.filter(node => node.parentId === parent).map((node, index, siblings) => <li key={node.id}>
    <strong>{node.label}</strong><p>{node.summary}</p>
    {onEdit && <details><summary>Edit {node.label}</summary><form key={node.label + node.summary + node.parentId} onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      apply(node.id, current => moveNode(editNode(current, node.id, { label: String(data.get('label') ?? ''), summary: String(data.get('summary') ?? '') }), node.id, String(data.get('parent') || '') || null));
    }}>
      <label>Title <input name="label" defaultValue={node.label} required/></label>
      <label>Details <textarea name="summary" defaultValue={node.summary} required/></label>
      <label>Parent topic <select name="parent" defaultValue={node.parentId || ''}><option value="">Independent tree</option>{state.nodes.filter(item => item.id !== node.id).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <button aria-description="Apply the wording and parent selected for this topic." type="submit">Save topic</button>
      {parent !== null && siblings.length > 1 && <>
        <button type="button" aria-description="Place this branch before its previous sibling." disabled={index === 0}
          onClick={() => apply(node.id, current => placeBeside(current, node.id, siblings[index - 1].id, false))}>Move earlier</button>
        <button type="button" aria-description="Place this branch after its next sibling." disabled={index === siblings.length - 1}
          onClick={() => apply(node.id, current => placeBeside(current, node.id, siblings[index + 1].id, true))}>Move later</button>
      </>}
      <button aria-description="Create a topic one level beneath this one." type="button" onClick={() => apply(node.id, current => addNode(current, node.id, { label: 'New topic', summary: 'Add details here.' }))}>Add child topic</button>
      <button aria-description="Remove this topic and its descendants after confirmation." type="button" onClick={() => { if (window.confirm('Delete this topic and its descendants?')) apply(node.id, current => deleteNode(current, node.id)); }}>Delete topic</button>
    </form></details>}
    {state.nodes.some(item => item.parentId === node.id) && branch(node.id)}
  </li>)}</ul>;
  return <details id="help-outline" tabIndex={-1} className="meeting-outline"><summary>Accessible outline and keyboard editing ({state.nodes.length} topics)</summary>
    {error && <p role="alert">{error}</p>}
    {onEdit && <button aria-description="Create a new root topic in the meeting." type="button" onClick={() => apply(null, current => addNode(current, null, { label: 'New tree', summary: 'Add the subject of this tree.' }))}>Add independent tree</button>}
    {branch(null)}
  </details>;
}
