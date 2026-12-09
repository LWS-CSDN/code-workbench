const { eq, desc } = require('drizzle-orm');
const { memberAccounts, memberAccountSelection } = require('./schema.cjs');

// Local profile selection only. Authentication and entitlements must be verified
// separately; presence in this repository never authorizes a request or feature.
class MemberAccountRepository {
  constructor(db) { this.db = db; }
  read() {
    const selection = this.db.select().from(memberAccountSelection).where(eq(memberAccountSelection.id, 'desktop')).get();
    const accounts = this.db.select().from(memberAccounts).orderBy(desc(memberAccounts.lastSelected)).all()
      .map(({ id, email, name, avatarUrl }) => ({ id, email, name, avatarUrl }));
    return { activeAccountId: selection?.activeAccountId ?? null, accounts };
  }
  // Call only with a profile returned by the central server after authentication.
  // Explicit fields keep credentials and caller-supplied plan claims out of SQLite.
  add(profile) {
    if (!profile || typeof profile.id !== 'string' || !profile.id.trim() || typeof profile.email !== 'string' || !profile.email.trim()) {
      throw new Error('A server member ID and email are required.');
    }
    for (const key of ['name', 'avatarUrl']) {
      if (profile[key] != null && typeof profile[key] !== 'string') throw new Error(`Invalid member ${key}.`);
    }
    return this.db.transaction(tx => {
      const repository = new MemberAccountRepository(tx);
      const lastSelected = repository.nextSelection();
      const values = { id: profile.id, email: profile.email, name: profile.name ?? null, avatarUrl: profile.avatarUrl ?? null, lastSelected };
      tx.insert(memberAccounts).values(values).onConflictDoUpdate({ target: memberAccounts.id, set: values }).run();
      repository.setActive(profile.id);
      return repository.read();
    }, { behavior: 'immediate' });
  }
  select(id) {
    return this.db.transaction(tx => {
      if (!tx.select().from(memberAccounts).where(eq(memberAccounts.id, id)).get()) throw new Error('Member account is not registered.');
      const repository = new MemberAccountRepository(tx);
      tx.update(memberAccounts).set({ lastSelected: repository.nextSelection() }).where(eq(memberAccounts.id, id)).run();
      repository.setActive(id);
      return repository.read();
    }, { behavior: 'immediate' });
  }
  remove(id) {
    return this.db.transaction(tx => {
      const repository = new MemberAccountRepository(tx);
      const current = repository.read();
      tx.delete(memberAccounts).where(eq(memberAccounts.id, id)).run();
      if (current.activeAccountId === id) repository.setActive(current.accounts.find(account => account.id !== id)?.id ?? null);
      return repository.read();
    }, { behavior: 'immediate' });
  }
  nextSelection() {
    const latest = this.db.select().from(memberAccounts).orderBy(desc(memberAccounts.lastSelected)).get();
    return (latest?.lastSelected ?? 0) + 1;
  }
  setActive(activeAccountId) {
    this.db.insert(memberAccountSelection).values({ id: 'desktop', activeAccountId })
      .onConflictDoUpdate({ target: memberAccountSelection.id, set: { activeAccountId } }).run();
  }
}
module.exports = { MemberAccountRepository };
