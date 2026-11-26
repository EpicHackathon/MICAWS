import type { MeetingNode } from '../shared/meetingSchema.js';

export default function DescriptionPermission({ nodes, allowed, onChange }: {
  nodes: MeetingNode[]; allowed: ReadonlySet<string>; onChange: (id: string, allow: boolean) => void;
}) {
  if (!nodes.length) return null;
  return (
    <label className="field-label">Topic description permissions
      <select value="" onChange={event => {
        const id = event.target.value;
        if (id) onChange(id, !allowed.has(id));
      }}>
        <option value="">Choose a topic to change permission</option>
        {nodes.map(node => (
          <option key={node.id} value={node.id}>
            {node.label} · {allowed.has(node.id) ? 'Protect description' : 'Allow AI to develop description'}
          </option>
        ))}
      </select>
    </label>
  );
}
