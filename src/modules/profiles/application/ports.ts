import type { CompanyProfile } from '../domain/company-profile.ts';

export interface ProfileRepository {
  load(tenantId: string): Promise<CompanyProfile | undefined>;
  save(profile: CompanyProfile): Promise<void>;
}
