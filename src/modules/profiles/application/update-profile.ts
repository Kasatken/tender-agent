import type { Result } from '../../../kernel/result.ts';
import type { CompanyProfile, ProfileError, ProfileInput } from '../domain/company-profile.ts';
import { createProfile } from '../domain/company-profile.ts';
import type { ProfileRepository } from './ports.ts';

export const updateProfile = async (
  repository: ProfileRepository,
  input: ProfileInput,
): Promise<Result<CompanyProfile, readonly ProfileError[]>> => {
  const created = createProfile(input);
  if (created.ok) {
    await repository.save(created.value);
  }
  return created;
};
