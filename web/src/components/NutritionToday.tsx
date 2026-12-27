import { api } from '../api.ts';
import { t } from '../i18n.ts';
import { useLoad } from './ui.tsx';

/** What is left to eat today, from Open Nutrilog. Loaded after the page; nothing shows when it isn't linked or reachable. */
export function NutritionToday() {
  const { data } = useLoad(() => api.linkedNutrition().catch(() => null));
  const food = data?.today;
  if (!food) return null;
  const protein = Math.round(food.targetProteinG - food.proteinG);
  const kcal = Math.round(food.targetKcal - food.kcal);
  return (
    <section className="section" aria-label={t('Food today', 'Eten vandaag')}>
      <h2 style={{ marginBottom: 12 }}>{t('Food today', 'Eten vandaag')}</h2>
      <div className="panel stack" style={{ gap: 8 }}>
        <div className="stat-row">
          <div className="stat">
            <div className="value">{Math.max(0, protein)}</div>
            <div className="label">{protein > 0 ? t('g protein to go', 'g eiwit te gaan') : t('g to go: protein reached', 'g te gaan: eiwit gehaald')}</div>
          </div>
          <div className="stat">
            <div className="value">{Math.abs(kcal)}</div>
            <div className="label">{kcal >= 0 ? t('kcal left', 'kcal over') : t('kcal above your target', 'kcal boven je doel')}</div>
          </div>
        </div>
        <div className="faint small">
          {t(
            `Eaten in Open Nutrilog: ${food.proteinG} of ${food.targetProteinG} g protein, ${food.kcal} of ${food.targetKcal} kcal.`,
            `Gegeten volgens Open Nutrilog: ${food.proteinG} van ${food.targetProteinG} g eiwit, ${food.kcal} van ${food.targetKcal} kcal.`,
          )}
        </div>
      </div>
    </section>
  );
}
