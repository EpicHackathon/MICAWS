import React, { useEffect, useRef, useState } from "react";
import { formatTime } from "../shared/formatTime.js";

import type { SavedSegment } from "../shared/savedMeeting.js";

export default function TranscriptCorrection({ segment, original, review, disabled, onSave }: {
  original?: SavedSegment; review?: (apply: (text: string) => void) => React.ReactNode;
  segment: SavedSegment; disabled: boolean; onSave: (segment: SavedSegment) => void;
}) {
  const [text, setText] = useState(segment.text);
  const [speaker, setSpeaker] = useState(segment.speaker || "");
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const changed =
    text.trim() &&
    (text !== segment.text || speaker !== (segment.speaker || ""));
  useEffect(() => {
    if (disabled || !changed) return;
    const timer = setTimeout(
      () =>
        saveRef.current({
          ...segment,
          revision: segment.revision + 1,
          text,
          speaker: speaker || null,
        }),
      1000,
    );
    return () => clearTimeout(timer);
  }, [text, speaker, segment, changed, disabled]);
  return (
    <div className="transcript-correction">
      <label>
        {formatTime(segment.time)} · revision {segment.revision}
        <textarea
          id={"passage-"+segment.id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={disabled}
          maxLength={2000}
        />
      </label>
      <label>
        Speaker
        <input
          value={speaker}
          onChange={(e) => setSpeaker(e.target.value)}
          disabled={disabled}
          maxLength={160}
        />
      </label>
      {original && <details><summary>Earlier wording (revision {original.revision})</summary>
        <p>{original.text}</p>
        <button aria-description="Replace the passage text with its retained original." type="button" disabled={disabled || !!changed || segment.text === original.text}
          onClick={() => onSave({...segment, revision: segment.revision + 1, text: original.text})}>Restore wording</button>
      </details>}
      {!disabled && !changed && text === segment.text && speaker === (segment.speaker || "") && review?.(suggestion => onSave({
        ...segment, revision: segment.revision + 1, text: suggestion,
      }))}
      <small role="status">
        {changed ? "Autosaves after a short pause…" : "Saved"}
      </small>
    </div>
  );
}
