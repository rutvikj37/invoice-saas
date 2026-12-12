import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Clock, Languages, PlayCircle, Video, VolumeX } from 'lucide-react';
import { TUTORIAL_MODULES, findTutorial } from '../utils/tutorials.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function Player({ video }) {
  const ref = useRef(null);
  const [now, setNow] = useState(0);
  const [mutedAuto, setMutedAuto] = useState(false);

  // Start playing as soon as the page opens. Browsers allow sound only after the
  // user has interacted with the site (e.g. clicked the sidebar link); otherwise
  // fall back to muted playback and show a "tap for sound" button.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setMutedAuto(false);
    el.muted = false;
    el.play().catch(() => {
      el.muted = true;
      el.play().then(() => setMutedAuto(true)).catch(() => {});
    });
  }, [video.id]);

  const unmute = () => {
    const el = ref.current;
    if (!el) return;
    el.muted = false;
    el.play().catch(() => {});
    setMutedAuto(false);
  };

  const seek = (t) => {
    const el = ref.current;
    if (!el) return;
    el.currentTime = t;
    if (mutedAuto) unmute();
    else el.play().catch(() => {});
  };

  const chapters = video.chapters || [];
  const activeIdx = chapters.reduce((acc, c, i) => (now >= c.t ? i : acc), -1);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_260px] gap-4">
      <div className="relative rounded-xl overflow-hidden bg-black">
        {mutedAuto && (
          <button
            type="button"
            onClick={unmute}
            className="absolute top-3 left-3 z-10 flex items-center gap-2 px-3 py-2 rounded-full bg-black/70 text-white text-label-lg font-label hover:bg-black/85"
          >
            <VolumeX className="w-4 h-4" /> Tap for sound
          </button>
        )}
        <video
          key={video.id}
          ref={ref}
          src={video.src}
          controls
          playsInline
          preload="auto"
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          onVolumeChange={(e) => { if (!e.currentTarget.muted) setMutedAuto(false); }}
          className="w-full aspect-video"
        >
          {video.captions && <track kind="subtitles" src={video.captions} srcLang="hi" label={video.language || 'Subtitles'} default />}
        </video>
      </div>
      <div className="flex flex-col gap-3">
        <div>
          <h2 className="font-title text-title-md text-light-on-surface">{video.title}</h2>
          <p className="text-body-sm text-light-on-surface-variant mt-1">{video.description}</p>
          <div className="flex flex-wrap gap-3 mt-2 text-body-sm text-light-outline">
            {video.duration && <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{video.duration}</span>}
            {video.language && <span className="flex items-center gap-1"><Languages className="w-3.5 h-3.5" />{video.language}</span>}
          </div>
        </div>
        {chapters.length > 0 && (
          <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-2">
            <div className="px-2 py-1 font-label text-label-md text-light-outline">Chapters</div>
            {chapters.map((c, i) => (
              <button
                key={c.t}
                type="button"
                onClick={() => seek(c.t)}
                className={`w-full flex items-center gap-3 px-2 py-1.5 rounded-md text-left text-body-sm hover:bg-light-surface-container ${
                  i === activeIdx ? 'bg-light-primary-container text-light-primary font-medium' : 'text-light-on-surface'
                }`}
              >
                <span className="w-10 shrink-0 tabular-nums text-light-outline">{fmt(c.t)}</span>
                <span>{c.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TutorialsPage() {
  const [params, setParams] = useSearchParams();
  const first = TUTORIAL_MODULES.flatMap((m) => m.videos)[0];
  const selected = findTutorial(params.get('video'))?.video || first;
  const total = TUTORIAL_MODULES.reduce((n, m) => n + m.videos.length, 0);

  useEffect(() => {
    if (params.get('video')) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [params]);

  const open = (id) => setParams({ video: id });

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-headline text-headline-sm text-light-on-surface flex items-center gap-2">
          <Video className="w-6 h-6 text-light-primary" /> Tutorials
        </h1>
        <p className="text-body-md text-light-on-surface-variant mt-1">
          Short videos for every part of TechX Invoice AI, grouped by module. {total} video{total === 1 ? '' : 's'} available — more coming soon.
        </p>
      </div>

      {selected && <Player video={selected} />}

      <div className="flex flex-col gap-5">
        {TUTORIAL_MODULES.map((m) => (
          <section key={m.id} id={m.id} className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-title text-title-sm text-light-on-surface">{m.title}</h3>
                <p className="text-body-sm text-light-outline">{m.description}</p>
              </div>
              <span className="shrink-0 px-2 py-0.5 rounded-full bg-light-surface-container text-label-sm font-label text-light-on-surface-variant">
                {m.videos.length ? `${m.videos.length} video${m.videos.length === 1 ? '' : 's'}` : 'Coming soon'}
              </span>
            </div>
            {m.videos.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
                {m.videos.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => open(v.id)}
                    className={`flex items-start gap-3 rounded-lg border p-3 text-left hover:border-light-primary ${
                      selected?.id === v.id ? 'border-light-primary bg-light-primary-container/40' : 'border-light-outline-variant'
                    }`}
                  >
                    <PlayCircle className="w-8 h-8 shrink-0 text-light-primary" />
                    <span className="min-w-0">
                      <span className="block font-label text-label-lg text-light-on-surface">{v.title}</span>
                      <span className="block text-body-sm text-light-outline">
                        {[v.duration, v.language].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
