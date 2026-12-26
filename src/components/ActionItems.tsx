import React, { useState } from 'react';
import type { MeetingState } from '../shared/meetingSchema';
import type { MeetingEditHandler } from './meetingTypes';
import WorkspaceIcon from './WorkspaceIcon';

// One task as the AI gives it to us: { id, text }.
type Task = MeetingState['actionItems'][number];

type Props = {
  
  items: Task[];
  onEdit?: MeetingEditHandler;
  taskEvidence?: (task: Task) => React.ReactNode;
  checklist?: boolean; // show checkboxes (the live page). The saved workspace tracks progress its own way.
  showIcon?: boolean;  // little tasks icon in the heading (teammates' design)
};

export default function ActionItems({ items, onEdit, taskEvidence, checklist = true, showIcon = false }: Props) {
  // Which tasks are ticked, kept by task id. A Set is like Java's HashSet<String>.
  // We keep this here (not in the AI's meeting data) so the AI can never un-tick a task.
  const [done, setDone] = useState<Set<string>>(new Set());
  const [due, setDue] = useState<Map<string, string>>(new Map());
  const toggle = (id: string) => setDone(current => {
    const next = new Set(current); // copy, never change React state in place
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const pickDate = (id: string, date: string) => setDue(current => {
    const next = new Map(current);    // 1. copy the Map (hint: like the Set copy, but Map)
    next.set(id, date);           // 2. put the date in (hint: Java's HashMap uses .put; JavaScript's Map uses...?)
    return next;                  // 3. hand it back
  });

  // Unfinished tasks first, finished ones sink to the bottom.
  const ordered = [...items].sort((a, b) => Number(done.has(a.id)) - Number(done.has(b.id)));
  const doneCount = items.filter(item => done.has(item.id)).length;
  const dueDate = (item: Task) => due.get(item.id) ?? item.due ?? ''; // your pick wins, else the AI's date
  const listText = ordered.map(item => (done.has(item.id) ? '☑ ' : '☐ ') +
    item.text + (dueDate(item) ? ' (due ' + dueDate(item) + ')' : '')).join('\n');
  return (
    <section aria-label="Meeting action items" id="help-tasks" tabIndex={-1} className="meeting-action-card">
      <h2>{showIcon && <WorkspaceIcon name="tasks"/>}Meeting action items ({checklist && doneCount ? `${doneCount}/${items.length} done` : items.length})</h2>
      {items.length > 0 && <button type="button" onClick={() =>
  navigator.clipboard.writeText(listText)}>Copy list</button>}
      {onEdit && <form className="manual-action" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const text = String(new FormData(form).get('text') ?? '').trim();
        if (!text) return;
        const item = { id: 'user-task-' + crypto.randomUUID(), text };
        onEdit(current => ({ ...current, actionItems: [...current.actionItems, item] }));
        form.reset();
      }}>
        <label>New action item <input name="text" required pattern=".*\S.*"/></label>
        <button type="submit" aria-description="Add this task to the meeting.">Add action item</button>
      </form>}
      {items.length ? (
        <ul className={'action-items' + (checklist ? ' checklist' : '')}>
          {ordered.map(item => {
            const isDone = checklist && done.has(item.id);
            return (
              <li key={item.id} className={isDone ? 'done' : undefined}>
                {checklist ? (
                  <label className="task-check">
                    <input type="checkbox" checked={isDone} onChange={() => toggle(item.id)}/>
                    <span className="task-text">{item.text}</span>
                  </label>
                ) : item.text}
                 <input type="date" value={dueDate(item)} onChange={event =>
  pickDate(item.id, event.target.value)} />
                {taskEvidence?.(item)}
                {onEdit && (
                  <details>
                    <summary>Edit task</summary>
                    <form key={item.text} onSubmit={event => {
                      event.preventDefault();
                      const text = String(new FormData(event.currentTarget).get('task') ?? '').trim();
                      if (text) onEdit(current => ({ ...current, actionItems: current.actionItems.map(task => task.id === item.id ? { ...task, text } : task) }));
                    }}>
                      <label>Task text <input name="task" defaultValue={item.text} required/></label>
                      <button aria-description="Apply the edited task wording." type="submit">Save task</button>
                      <button aria-description="Remove this task from the meeting." type="button" onClick={() => onEdit(current => ({ ...current, actionItems: current.actionItems.filter(task => task.id !== item.id) }))}>Delete task</button>
                    </form>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="action-items-empty">No action items yet.</p>}
    </section>
  );
}

