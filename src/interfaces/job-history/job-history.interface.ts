export interface StoredJobRecord {
  id?: number;
  url: string;
  title: string;
  company?: string;
  description?: string;
  /** Classifier fit score (0-100); absent when the job was never evaluated. */
  score?: number;
  sent_at?: Date;
}

export interface JobToPersist {
  url: string;
  title: string;
  company?: string;
  description?: string;
  score?: number;
}
