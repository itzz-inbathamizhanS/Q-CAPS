import { PriorityLevel } from '@/features/skills/skillsTypes';
import { CurriculumModule } from '@/features/curriculum/curriculumTypes';
import type { RecommendationReason } from '@/services/backendService';

export type ModuleLevel = 'Beginner' | 'Intermediate' | 'Advanced';

// LearningModule is just a CurriculumModule that has been enriched by the recommendation engine
export interface LearningModule extends CurriculumModule {
  progressPercentage: number;
  recommendationReason?: string;
  priorityLevel?: PriorityLevel;
  isRecommended?: boolean;
  reasons?: RecommendationReason[]; // structured factors from the server ("Why this?")
  /** Where the recommendation's button goes (module, its quiz, or a mission) and what it says. */
  ctaPath?: string;
  ctaLabel?: string;
}
