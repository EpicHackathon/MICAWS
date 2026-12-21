import { createPortal } from 'react-dom';
import React, { useEffect, useRef, useState } from 'react';
import type { TranscriptSegment } from './meetingTypes';
import { formatTime } from '../shared/formatTime.js';

const languageCodes: Record<string, string> = { english: 'en', spanish: 'es', french: 'fr', german: 'de', portuguese: 'pt', chinese: 'zh', japanese: 'ja', korean: 'ko', hindi: 'hi', arabic: 'ar' };
export function transcriptLanguageTag(language = '') {
  const key = language.toLowerCase().trim();
  const named = Object.hasOwn(languageCodes, key) ? languageCodes[key] : undefined;
  if (named) return named;
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language)) return undefined;
  try { return Intl.getCanonicalLocales(language)[0]; } catch { return undefined; }
}

// Live transcript in the side panel. Scrolls on its own and follows the newest line,
// unless you've scrolled up to reread something (then it leaves you where you are).
export function useReadingPreferences() {
  const [follow, setFollow] = useState(true);
  const [announce, setAnnounce] = useState(false);
  const readingControls = (
    <div className="transcript-reading-controls" aria-label="Transcript reading controls">
      <button aria-description="Toggle automatic scrolling as new transcript lines arrive." type="button" onClick={() => setFollow(value => !value)}>{follow ? 'Pause following' : 'Follow latest'}</button>
      <button aria-description="Toggle screen reader announcements for incoming passages." type="button" aria-pressed={announce} onClick={() => setAnnounce(value => !value)}>Announce new lines</button>
    </div>
  );

  return { follow, setFollow, announce, readingControls };
}

export type ReadingPreferences = ReturnType<typeof useReadingPreferences>;

type Props = {
  preferences?: ReadingPreferences;
  segments?: TranscriptSegment[];
  isRecording?: boolean;
  onSeek?: (seconds: number) => void;
  translations?: string[];
  translationLanguage?: string;
};

export default function TranscriptPanel({ preferences, segments = [], isRecording = false, onSeek, translations = [], translationLanguage }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const local = useReadingPreferences();
  const { follow, setFollow, announce, readingControls } = preferences ?? local;
  const [announcement, setAnnouncement] = useState('');
  const previousCount = useRef(segments.length);

  function handleScroll() {
    const el = scroller.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight >= 40) setFollow(false);
  }

  useEffect(() => {
    const el = scroller.current;
    if (el && follow) el.scrollTop = el.scrollHeight;
  }, [segments.length, follow]);

  useEffect(() => {
    if (announce && segments.length > previousCount.current) {
      const latest = segments[segments.length - 1];
      setAnnouncement(`Transcript line ${segments.length}. ${latest.speaker ? latest.speaker + ': ' : ''}${latest.text.slice(0, 1500)}`);
    }
    if (!announce || !segments.length) setAnnouncement('');
    previousCount.current = segments.length;
  }, [segments, announce]);

  const live = !!preferences;
  // A hidden panel has no scroll height. Catch up on reveal unless the
  // reader paused following, and keep opt-in announcements outside the dock.
  useEffect(() => {
    const el = scroller.current;
    if (!live || !el || !follow || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => { if (el.clientHeight) el.scrollTop = el.scrollHeight; });
    observer.observe(el);
    return () => observer.disconnect();
  }, [follow, live]);
  const status = <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>;

  return (
    // Labelled "Transcript" only once something has been said (an empty panel isn't a transcript yet).
    <section className="transcript-panel" aria-label={segments.length ? 'Transcript' : 'Transcript (empty)'}>
      <header className="transcript-head">
        {!preferences && <h3>Transcript</h3>}
        <span className="transcript-count">
          {isRecording && <span className="transcript-live" aria-hidden="true" />}
          {segments.length} line{segments.length === 1 ? '' : 's'}
        </span>
      </header>
      {!preferences && readingControls}
      {preferences ? createPortal(status, document.body) : status}
      <div aria-label="Transcript passages" role="region" className="transcript-scroll" ref={scroller} onScroll={handleScroll} tabIndex={0}>
        {segments.length === 0 ? (
          <p className="transcript-empty">Nothing said yet. Press Start Recording to begin.</p>
        ) : (
          segments.map((segment, index) => (
            <p key={index} className="transcript-line" dir="auto">
              {onSeek ? <button aria-description="Seek to this passage in the meeting recording." type="button" className="transcript-time" aria-label={`Play recording at ${formatTime(segment.time)}`} onClick={() => onSeek(segment.time)}>{formatTime(segment.time)}</button>
                : <span className="transcript-time">{formatTime(segment.time)}</span>}{' '}
              {segment.speaker && <strong className="transcript-speaker">{segment.speaker}: </strong>}
              {segment.text}
              {translations[index] && <span className="transcript-translation" style={{ display: 'block' }}><span lang="en">Translation: </span><bdi lang={transcriptLanguageTag(translationLanguage)} dir="auto">{translations[index]}</bdi></span>}
            </p>
          ))
        )}
      </div>
    </section>
  );
}
