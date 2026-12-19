import { Injectable, Optional } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { JobConfigService } from '../../config/job-config.service';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { LioAgentConfig } from '../../interfaces/agent-config/agent-config.interface';
import {
  BaseCvData,
  CvOptimizationConfig,
} from '../../interfaces/cv/cv.interface';
import { csv } from '../../utils/collections';
import { findExistingFile, parseYamlObject } from '../../utils/yaml';

@Injectable()
export class CvConfigService {
  private cachedBaseCv: BaseCvData | null = null;
  private cachedBaseCvKey: string | null = null;

  constructor(
    @Optional() private readonly jobConfigService?: JobConfigService,
    @Optional() private readonly homeService?: LioApplyHomeService,
  ) {}

  getCvOptimizationConfig(): CvOptimizationConfig {
    let yamlCv: Partial<CvOptimizationConfig> | undefined;
    try {
      yamlCv = this.jobConfigService?.getConfig?.()?.cvOptimization;
    } catch {
      yamlCv = undefined;
    }

    let homeAi: LioAgentConfig['ai'] | undefined;
    let homeCvFile: string | undefined;
    try {
      homeAi = this.homeService?.readConfig?.()?.ai;
      homeCvFile = this.homeService?.getPaths?.()?.cvFile;
    } catch {
      homeAi = undefined;
      homeCvFile = undefined;
    }

    const envProvider = process.env.CV_PROVIDER?.trim();
    const envFallbacks = process.env.CV_FALLBACK_PROVIDERS
      ? csv(process.env.CV_FALLBACK_PROVIDERS)
      : undefined;
    const yamlFallbacks = Array.isArray(yamlCv?.fallbackProviders)
      ? yamlCv.fallbackProviders
          .map((p) => String(p).trim().toLowerCase())
          .filter(Boolean)
      : undefined;
    const homeFallbacks = Array.isArray(homeAi?.fallbackProviders)
      ? homeAi.fallbackProviders
          .map((p) => String(p).trim().toLowerCase())
          .filter(Boolean)
      : undefined;

    const defaultBaseCvPath =
      homeCvFile && fs.existsSync(homeCvFile)
        ? homeCvFile
        : path.resolve(process.cwd(), 'cv.base.yaml');

    return {
      provider: envProvider || yamlCv?.provider || homeAi?.provider || 'auto',
      model: process.env.CV_MODEL?.trim() || yamlCv?.model || homeAi?.model,
      baseUrl: process.env.CV_BASE_URL?.trim() || yamlCv?.baseUrl,
      baseCvPath:
        process.env.CV_BASE_PATH || yamlCv?.baseCvPath || defaultBaseCvPath,
      fallbackProviders: envFallbacks?.length
        ? envFallbacks
        : yamlFallbacks?.length
          ? yamlFallbacks
          : homeFallbacks,
    };
  }

  getBaseCv(): BaseCvData {
    const { baseCvPath } = this.getCvOptimizationConfig();
    const resolvedBase = path.isAbsolute(baseCvPath)
      ? baseCvPath
      : path.resolve(process.cwd(), baseCvPath);

    let homeCvFile: string | undefined;
    try {
      homeCvFile = this.homeService?.getPaths?.()?.cvFile;
    } catch {
      homeCvFile = undefined;
    }

    const cvPath = findExistingFile([
      resolvedBase,
      ...(homeCvFile ? [homeCvFile] : []),
      path.resolve(process.cwd(), 'cv.base.yaml'),
      path.resolve(process.cwd(), 'cv.base.example.yaml'),
      '/usr/src/app/cv.base.yaml',
    ]);

    if (cvPath) {
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(cvPath).mtimeMs;
      } catch {
        mtimeMs = 0;
      }
      const cacheKey = `${cvPath}:${mtimeMs}`;
      if (this.cachedBaseCv && this.cachedBaseCvKey === cacheKey) {
        return this.cachedBaseCv;
      }

      const parsed = parseYamlObject<BaseCvData>(
        fs.readFileSync(cvPath, 'utf8'),
      );
      if (parsed?.name) {
        const normalized: BaseCvData = {
          ...parsed,
          contact:
            parsed.contact && typeof parsed.contact === 'object'
              ? parsed.contact
              : { email: '', linkedin: '', github: '' },
          experience: Array.isArray(parsed.experience) ? parsed.experience : [],
          projects: Array.isArray(parsed.projects) ? parsed.projects : [],
          education: Array.isArray(parsed.education) ? parsed.education : [],
          languages: Array.isArray(parsed.languages) ? parsed.languages : [],
          certifications: Array.isArray(parsed.certifications)
            ? parsed.certifications
            : [],
          technologies:
            parsed.technologies && typeof parsed.technologies === 'object'
              ? parsed.technologies
              : {},
        };
        this.cachedBaseCvKey = cacheKey;
        return (this.cachedBaseCv = normalized);
      }
    }

    throw new Error(
      "Currículo base não encontrado: crie o arquivo 'cv.base.yaml' (ou ~/.lioapply/cv.yaml) ou defina CV_BASE_PATH no ambiente.",
    );
  }
}
