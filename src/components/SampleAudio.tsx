import React, { useEffect, useRef, useState } from 'react';
import { encodeWav } from '../audio/encodeWav';

// A soft, looping phrase with different dynamics and rests. No asset fetch or AI.
function phrase() {
  const rate = 16000;
  const samples = new Float32Array(rate * 8);
  const notes = [262, 330, 392, 494, 440, 392, 330, 294];
  notes.forEach((frequency, index) => {
    const level = [0.2, 0.09, 0.16, 0.24, 0.12, 0.2, 0.14, 0.08][index];
    for (let i = 0; i < rate; i++) {
      const t = i / rate;
      const phase = 2 * Math.PI * frequency * t;
      const envelope = (1 - Math.exp(-50 * t)) * Math.exp(-5 * t) * (1 - t);
      samples[index * rate + i] = level * envelope * (Math.sin(phase) + .25 * Math.sin(2 * phase));
    }
  });
  return encodeWav(samples, rate);
}

export default function SampleAudio({ player, onSignal }: {
  player: React.RefObject<HTMLAudioElement | null>;
  onSignal: (signal?: AnalyserNode) => void;
}) {
  const analyser = useRef<AnalyserNode | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const audio = player.current!;
    const url = URL.createObjectURL(phrase());
    audio.src = url;
    return () => {
      if (!audio.paused) audio.pause();
      URL.revokeObjectURL(url);
      if (analyser.current) void (analyser.current.context as AudioContext).close();
      analyser.current = null;
      onSignal();
    };
  }, [player, onSignal]);
  async function play() {
    const audio = player.current!;
    try {
      if (!analyser.current) {
        const context = new AudioContext();
        analyser.current = context.createAnalyser();
        context.createMediaElementSource(audio).connect(analyser.current);
        analyser.current.connect(context.destination);
      }
      await (analyser.current.context as AudioContext).resume();
      if (!audio.paused && player.current === audio) {
        setError(false);
        onSignal(analyser.current);
      }
    } catch {
      audio.pause();
      setError(true);
    }
  }
  return <div className="sample-audio">
    <strong>Sample audio</strong>
    <audio ref={player} aria-label="Sample audio" controls loop onPlay={play} onPause={() => onSignal()}
      onSeeking={() => onSignal()} onSeeked={event => { if (!event.currentTarget.paused) void play(); }}/>
    <small>{error ? 'Audio preview unavailable in this browser.' :
      'Loop a local melody to preview map pulses. Load a sample meeting for instant topics. Motion settings apply.'}</small>
  </div>;
}
