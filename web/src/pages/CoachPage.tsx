import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { CoachMessage } from '@shared/types.ts';
import { api } from '../api.ts';
import { useInfo } from '../App.tsx';
import { ErrorState, Loading, toast, useLoad } from '../components/ui.tsx';
import { t } from '../i18n.ts';

const prompts = () => [
  t("How do I reach today's goal?", 'Hoe haal ik mijn dagdoel?'),
  t('How was my week?', 'Hoe was mijn week?'),
  t('Analyse my progress', 'Analyseer mijn voortgang'),
  t('Which exercises are stalling and what should I change?', 'Welke oefeningen stagneren en wat moet ik veranderen?'),
  t('Am I training enough for my goal?', 'Train ik genoeg voor mijn doel?'),
  t('Explain my next weights', 'Leg mijn volgende gewichten uit'),
  t('How are my recovery and training load?', 'Hoe zit het met mijn herstel en trainingsbelasting?'),
];

/** Tiny markdown subset: **bold**, headings and bullet markers. */
function renderText(text: string): ReactNode {
  return text.split('\n').map((line, i) => {
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    const content = heading ? heading[1] : line.replace(/^\s*[-*]\s+/, '• ');
    const parts = content.split(/(\*\*[^*]+\*\*)/g).map((p, j) => (p.startsWith('**') && p.endsWith('**') ? <strong key={j}>{p.slice(2, -2)}</strong> : p));
    return (
      <span key={i}>
        {heading ? <strong>{parts}</strong> : parts}
        {'\n'}
      </span>
    );
  });
}

export default function CoachPage() {
  const info = useInfo();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload, setData } = useLoad(() => api.coachMessages());
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const messages: CoachMessage[] = data?.messages ?? [];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  useEffect(() => {
    if (params.get('ask') === 'stall') {
      setText(t('Some exercises are stalling. What should I change?', 'Sommige oefeningen stagneren. Wat moet ik veranderen?'));
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const send = async (content: string) => {
    const trimmed = content.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setText('');
    const optimistic: CoachMessage = { id: -1, role: 'user', content: trimmed, createdAt: new Date().toISOString() };
    setData({ messages: [...messages, optimistic] });
    try {
      const res = await api.sendCoach(trimmed);
      setData({ messages: [...messages, ...res.messages] });
    } catch (e) {
      setData({ messages });
      setText(trimmed);
      toast((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };

  if (loading && !data) return <Loading />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');

  return (
    <main className="page" style={{ paddingBottom: 'calc(var(--nav-h) + 150px + var(--safe-b))' }}>
      <div className="page-head">
        <h1>Coach</h1>
        {messages.length > 0 && (
          <button
            className="link-btn small"
            onClick={async () => {
              if (!confirm(t('Clear the conversation?', 'Het gesprek wissen?'))) return;
              try {
                await api.clearCoach();
                setData({ messages: [] });
              } catch (e) {
                toast((e as Error).message);
              }
            }}
          >
            {t('Clear', 'Wissen')}
          </button>
        )}
      </div>

      {messages.length === 0 && (
        <div className="panel stack" style={{ marginBottom: 16 }}>
          <p style={{ margin: 0 }}>
            {t(
              'Ask how to reach your daily goal, how your week went, or about your gym progress, plateaus, recovery and program. The answers are based on what you have logged.',
              'Vraag hoe je je dagdoel haalt, hoe je week ging, of naar je voortgang in de gym, plateaus, herstel en je programma. De antwoorden zijn gebaseerd op wat je hebt gelogd.',
            )}
          </p>
          <p className="faint small" style={{ margin: 0 }}>
            {t(
              'The coach explains points and weights but never calculates them: points come from the app, your next weights from your logged sets.',
              'De coach legt punten en gewichten uit maar rekent ze nooit zelf uit: punten komen uit de app, je volgende gewichten uit je gelogde sets.',
            )}
            {!info.aiConfigured &&
              t(
                ' AI is off, so the coach only shows the facts from what you logged. Turn on AI in Profile → AI settings.',
                ' AI staat uit, dus de coach toont alleen de feiten uit wat je gelogd hebt. Zet AI aan via Profiel → AI-instellingen.',
              )}
          </p>
        </div>
      )}

      <div className="chat">
        {messages.map((m) => (
          <div key={`${m.id}-${m.createdAt}`} className={`msg ${m.role}`}>
            {m.role === 'assistant' ? renderText(m.content) : m.content}
          </div>
        ))}
        {sending && (
          <div className="msg assistant" aria-label={t('The coach is typing', 'De coach typt')}>
            <span className="typing">
              <i />
              <i />
              <i />
            </span>
          </div>
        )}
        {lastAssistant && !sending && info.aiConfigured && (
          <button
            className="btn block"
            onClick={() => navigate(`/program?instructions=${encodeURIComponent(`${t('Apply this advice from the coach', 'Pas dit advies van de coach toe')}:\n${lastAssistant.content.slice(0, 1500)}`)}`)}
          >
            {t('Adjust program with this advice', 'Programma aanpassen met dit advies')}
          </button>
        )}
        <div ref={endRef} />
      </div>

      <div className="composer">
        <div className="composer-prompts">
          <div className="prompts">
            {prompts().map((p) => (
              <button key={p} onClick={() => void send(p)} disabled={sending}>
                {p}
              </button>
            ))}
          </div>
        </div>
        <form onSubmit={onSubmit}>
          <textarea
            className="textarea"
            rows={1}
            placeholder={t('Ask your coach', 'Vraag het je coach')}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(text);
              }
            }}
          />
          <button className="btn primary" disabled={sending || !text.trim()}>
            {t('Send', 'Versturen')}
          </button>
        </form>
      </div>
    </main>
  );
}
