import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Clock, Languages, Play, Video, X } from 'lucide-react';
import { TUTORIAL_MODULES, findTutorial } from '../utils/tutorials.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Opens only when the user clicks a video, so it plays right away with sound.
function VideoModal({ video, onClose }) {
  const ref = useRef(null);
  const [now, setNow] = useState(0);
  const chapters = video.chapters || [];
  const activeIdx = chapters.reduce((acc, c, i) => (now >= c.t ? i : acc), -1);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const seek = (t) => {
    const el = ref.current;
    if (!el) return;
    el.currentTime = t;
    el.play().catch(() => {});
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-video-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl rounded-2xl bg-light-surface-container-lowest shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3 border-b border-light-outline-variant">
          <div className="min-w-0">
            <h2 id="tutorial-video-title" className="font-title text-title-md text-light-on-surface">{video.title}</h2>
            <div className="flex flex-wrap gap-3 text-body-sm text-light-outline">
              {video.duration && <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{video.duration}</span>}
              {video.language && <span className="flex items-center gap-1"><Languages className="w-3.5 h-3.5" />{video.language}</span>}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close video"
            onClick={onClose}
            className="shrink-0 p-2 rounded-full text-light-on-surface-variant hover:bg-light-surface-container"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_240px]">
          <video
            ref={ref}
            src={video.src}
            controls
            autoPlay
            playsInline
            onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
            className="w-full aspect-video bg-black"
          />
          {chapters.length > 0 && (
            <div className="p-2 border-t lg:border-t-0 lg:border-l border-light-outline-variant max-h-48 lg:max-h-none overflow-y-auto">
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
    </div>
  );
}

export function TutorialsPage() {
  const [params, setParams] = useSearchParams();
  // ?video=<id> opens that video (e.g. a link from elsewhere in the app).
  const selected = findTutorial(params.get('video'))?.video || null;
  const total = TUTORIAL_MODULES.reduce((n, m) => n + m.videos.length, 0);

  const open = (id) => setParams({ video: id });
  const close = () => setParams({}, { replace: true });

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
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-3">
                {m.videos.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => open(v.id)}
                    className="group text-left rounded-xl border border-light-outline-variant overflow-hidden hover:border-light-primary hover:shadow-md transition"
                  >
                    <span className="relative block aspect-video bg-gradient-to-br from-indigo-600 to-violet-700">
                      <span className="absolute inset-0 flex items-center justify-center">
                        <span className="w-14 h-14 rounded-full bg-white/90 group-hover:bg-white flex items-center justify-center shadow-lg group-hover:scale-110 transition">
                          <Play className="w-6 h-6 text-indigo-700 ml-0.5" fill="currentColor" />
                        </span>
                      </span>
                      {v.duration && (
                        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/70 text-white text-label-sm font-label">{v.duration}</span>
                      )}
                    </span>
                    <span className="block p-3">
                      <span className="block font-label text-label-lg text-light-on-surface">{v.title}</span>
                      <span className="block text-body-sm text-light-outline mt-0.5">{v.description}</span>
                      {v.language && <span className="block text-body-sm text-light-outline mt-1">{v.language}</span>}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>

      {selected && <VideoModal key={selected.id} video={selected} onClose={close} />}
    </div>
  );
}
