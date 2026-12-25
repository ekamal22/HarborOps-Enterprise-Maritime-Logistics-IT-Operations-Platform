// A pool of signed-in users that stays inside the per-user request limits. It never sends more than
// `budget` requests of one user in any `windowMs`, so a fixed one-minute window on the server cannot
// overflow, and never two requests of one user at once. Time spent waiting is outside every sample.
export class Pool {
  constructor(sessions, { budget, windowMs, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
    Object.assign(this, { budget, windowMs, now, sleep, waiting: [] });
    this.members = sessions.map(session => ({ session, sent: [], busy: false }));
  }
  remaining(member) {
    const from = this.now() - this.windowMs;
    while (member.sent.length && member.sent[0] <= from) member.sent.shift();
    return this.budget - member.sent.length;
  }
  available() { return this.members.reduce((sum, m) => sum + this.remaining(m), 0); }
  // Call before a timed block, so the block itself never pauses.
  async reserve(requests) {
    if (requests > this.members.length * this.budget) throw new Error(`${this.members.length} users cannot send ${requests} requests in one window`);
    while (this.available() < requests) await this.sleep(250);
  }
  async take(requests = 1) {
    for (;;) {
      const free = this.members.filter(m => !m.busy && this.remaining(m) >= requests);
      if (free.length) {
        const member = free.reduce((a, b) => this.remaining(b) > this.remaining(a) ? b : a);
        member.busy = true;
        for (let i = 0; i < requests; i++) member.sent.push(this.now());
        return member;
      }
      if (!this.members.some(m => m.busy)) await this.sleep(50); // nobody will release: wait for the window
      else await new Promise(resolve => this.waiting.push(resolve));
    }
  }
  release(member) { member.busy = false; this.waiting.shift()?.(); }
}
