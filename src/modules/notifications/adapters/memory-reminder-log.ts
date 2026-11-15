import type { ReminderLog } from '../application/ports.ts';

export class MemoryReminderLog implements ReminderLog {
  private readonly sent = new Map<string, Set<string>>();

  async sentKeys(recipientId: string): Promise<ReadonlySet<string>> {
    return new Set(this.sent.get(recipientId));
  }

  async markSent(recipientId: string, keys: readonly string[]): Promise<void> {
    const existing = this.sent.get(recipientId) ?? new Set<string>();
    for (const key of keys) {
      existing.add(key);
    }
    this.sent.set(recipientId, existing);
  }
}
