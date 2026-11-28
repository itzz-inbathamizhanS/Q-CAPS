import React, { useEffect, useMemo, useState } from 'react';
import { LearningHeader } from '@/features/learning/components/LearningHeader';
import { LearningEmptyState } from '@/features/learning/components/LearningEmptyState';
import { RecommendedLearning } from '@/features/learning/components/RecommendedLearning';
import { LearningCatalog } from '@/features/learning/components/LearningCatalog';
import type { LearningModule } from '@/features/learning/learningTypes';
import { useCurriculumStore } from '@/features/curriculum/curriculumStore';
import { curriculumModules } from '@/data/curriculumData';
import { getMyRecommendation, type UserRecommendation, type RecommendationItem } from '@/services/backendService';
import { resolveRecommendedModule } from '@/features/curriculum/recommendedModule';
import { Card } from '@/components/ui/Card';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; rec: UserRecommendation };

const ACTION_TEXT: Record<string, string> = {
  assess: 'Take this module quiz to establish your level',
  learn: 'Study this module',
  practice: 'Practise: complete the linked practical',
};

/** The card's one-line reason, from the most specific structured reason the server gave. */
function cardReason(action: string, reasons: RecommendationItem['reasons']): string {
  const quiz = reasons.find((r) => r.type === 'module_quiz');
  if (quiz) return `You scored ${Math.round(Number(quiz.score))}% on this module's quiz (pass mark ${String(quiz.passing_score)}%). Review it and retake the quiz.`;
  const weak = reasons.find((r) => r.type === 'weak_competency');
  if (weak) return `You answered ${String(weak.correct)} of ${String(weak.total)} questions on ${String(weak.competency_name)} correctly. This module teaches it.`;
  return ACTION_TEXT[action] ?? '';
}

/** The button of one recommendation: assess opens the quiz, a mission practical opens the mission, else the module. */
function callToAction(action: string, moduleId: string, practical: RecommendationItem['practical'], started: boolean) {
  if (action === 'assess') return { path: `/quiz/${moduleId}`, label: 'Take Module Quiz' };
  if (action === 'practice' && practical?.kind === 'mission') return { path: `/missions/${practical.id}`, label: 'Start Mission' };
  return { path: `/learning/${moduleId}`, label: started ? 'Continue Learning' : 'Start Module' };
}

/** Server recommendations (the single engine in backend/main_api/recommendation.py) as learning-module cards. */
function recommendedModules(rec: UserRecommendation, completed: string[]): LearningModule[] {
  const byId = new Map(curriculumModules.map((m) => [m.id, m]));
  const items: { id: string; action: string; practical: RecommendationItem['practical']; reason: string; reasons: RecommendationItem['reasons'] }[] =
    rec.recommendations && rec.recommendations.length > 0
      ? rec.recommendations.filter((r) => r.module_id).map((r) => ({
          id: r.module_id as string, action: r.action, practical: r.practical, reason: cardReason(r.action, r.reasons), reasons: r.reasons,
        }))
      : rec.course_id
        ? [{ id: rec.course_id, action: 'learn', practical: null, reason: rec.reason, reasons: rec.reasons ?? [] }]
        : [];
  const out: LearningModule[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    // Never link to a locked module: send the learner to the first open prerequisite instead.
    const resolved = resolveRecommendedModule(curriculumModules, item.id, completed);
    if (!resolved || seen.has(resolved.moduleId)) continue;
    const mod = byId.get(resolved.moduleId);
    if (!mod) continue;
    seen.add(mod.id);
    const target = byId.get(item.id);
    const action = resolved.redirected ? 'learn' : item.action;
    const cta = callToAction(action, mod.id, resolved.redirected ? null : item.practical, completed.includes(mod.id));
    out.push({
      ...mod,
      progressPercentage: completed.includes(mod.id) ? 100 : 0,
      recommendationReason: resolved.redirected && target
        ? `${target.code} ${target.title} is locked until its prerequisites are complete, so start here.`
        : item.reason,
      reasons: item.reasons,
      isRecommended: true,
      ctaPath: cta.path,
      ctaLabel: cta.label,
    });
  }
  return out;
}

type PathMode = 'recommended' | 'own';
const PATH_KEY = 'qcaps.learningPath';

function savedPathMode(): PathMode {
  try {
    return localStorage.getItem(PATH_KEY) === 'own' ? 'own' : 'recommended';
  } catch {
    return 'recommended'; // storage blocked (private mode): fall back to the default without failing the page
  }
}

/** The learner's choice between the recommended queue and picking modules themselves. Stored in this browser only. */
const PathSwitch: React.FC<{ mode: PathMode; onChange: (m: PathMode) => void }> = ({ mode, onChange }) => (
  <div className="learning-path-switch">
    <div className="filter-tabs" role="radiogroup" aria-label="How do you want to learn?">
      {([['recommended', 'Recommended for me'], ['own', 'My own path']] as const).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={mode === id}
          className={`filter-tab${mode === id ? ' active' : ''}`}
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
    <span>
      {mode === 'recommended'
        ? 'Modules ordered by your diagnostic, quiz results and skill gaps.'
        : 'Pick any open module from the catalogue. Your recommendations are still here when you switch back.'}
    </span>
  </div>
);

export const Learning: React.FC = () => {
  const { completedModules } = useCurriculumStore();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [mode, setModeState] = useState<PathMode>(savedPathMode);
  const setMode = (m: PathMode) => {
    setModeState(m);
    try {
      localStorage.setItem(PATH_KEY, m);
    } catch {
      /* storage blocked: the choice still applies for this visit */
    }
  };

  useEffect(() => {
    let live = true;
    getMyRecommendation()
      .then((rec) => live && setState({ status: 'ready', rec }))
      .catch((e: unknown) => live && setState({ status: 'error', message: e instanceof Error ? e.message : 'Request failed' }));
    return () => {
      live = false;
    };
  }, []);

  const allModules: LearningModule[] = useMemo(
    () => curriculumModules.map((m) => ({ ...m, progressPercentage: completedModules.includes(m.id) ? 100 : 0 })),
    [completedModules],
  );
  const recommended = state.status === 'ready' ? recommendedModules(state.rec, completedModules) : [];
  const firstOpenModule = curriculumModules.find(
    (m) => !completedModules.includes(m.id) && m.prerequisites.every((p) => completedModules.includes(p)),
  )?.id;
  const hasEvidence = state.status === 'ready' && state.rec.status !== 'no_evidence';

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--color-bg)', paddingBottom: '80px' }}>
      <LearningHeader hasAssessmentEvidence={hasEvidence} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <PathSwitch mode={mode} onChange={setMode} />
        {mode === 'recommended' && state.status === 'loading' && <p role="status">Loading your recommendations…</p>}
        {mode === 'recommended' && state.status === 'error' && (
          <Card variant="glass" padding="normal">
            <p role="alert" style={{ margin: 0 }}>
              Your recommendations could not be loaded ({state.message}). The catalogue below is still available.
            </p>
          </Card>
        )}
        {mode === 'recommended' && state.status === 'ready' && !hasEvidence && <LearningEmptyState firstModuleId={firstOpenModule} />}
        {mode === 'recommended' && state.status === 'ready' && hasEvidence && (
          <RecommendedLearning recommendedModules={recommended} topPriorityReason={state.rec.reason} topReasons={state.rec.reasons} />
        )}

        <div id="learning-catalog">
          <LearningCatalog allModules={allModules} />
        </div>
      </div>
    </div>
  );
};

export default Learning;
