import type { ProfileRepository } from '../application/ports.ts';
import type { CompanyProfile } from '../domain/company-profile.ts';

export class MemoryProfileStore implements ProfileRepository {
  private readonly profiles = new Map<string, CompanyProfile>();

  async load(tenantId: string): Promise<CompanyProfile | undefined> {
    return this.profiles.get(tenantId);
  }

  async save(profile: CompanyProfile): Promise<void> {
    this.profiles.set(profile.tenantId, profile);
  }
}
