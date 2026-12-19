import { UserProfileCriteria } from '../classifier/system-one.interface';
import { JobEvaluationResult } from '../classifier/classifier.interface';
import {
  CvTailoredPatchDto,
  SupportedCvLanguage,
  TailoredCvEvaluation,
} from '../cv/cv.interface';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpCandidateJobInput {
  title: string;
  company?: string;
  url?: string;
  location?: string;
  description?: string;
  text?: string;
}

export interface McpDeduplicateJobsInput {
  jobs: McpCandidateJobInput[];
  againstTracked?: boolean;
}

export interface McpDeduplicateJobsOutput {
  totalInput: number;
  uniqueCount: number;
  duplicatesRemoved: number;
  uniqueJobs: Array<{
    title: string;
    company?: string;
    url: string;
    location?: string;
    text: string;
  }>;
}

export interface McpClassifyJobsInput {
  jobs: McpCandidateJobInput[];
  deduplicate?: boolean;
  againstTracked?: boolean;
  profile?: Partial<UserProfileCriteria>;
  batchSize?: number;
}

export interface McpClassifyJobsOutput {
  provider: string;
  totalInput: number;
  uniqueEvaluated: number;
  duplicatesRemoved: number;
  approvedCount: number;
  approvedJobs: Array<{
    title: string;
    company?: string;
    url: string;
    location?: string;
    score: number;
    reason: string;
  }>;
  results: Array<{
    title: string;
    company?: string;
    url: string;
    evaluation: JobEvaluationResult;
  }>;
}

export interface McpOptimizeCvInput {
  title: string;
  company?: string;
  description: string;
  outputPath?: string;
  audit?: boolean;
}

export interface McpOptimizeCvOutput {
  fileName: string;
  filePath: string;
  pdfSizeBytes: number;
  evaluation: TailoredCvEvaluation;
}

export interface McpCompileCvInput {
  title: string;
  company?: string;
  language?: SupportedCvLanguage;
  patch: Partial<CvTailoredPatchDto>;
  outputPath?: string;
}
