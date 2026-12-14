import type { BridgeConfig } from "../core/config.js";
import { runProcess } from "../core/delegate.js";
import { ENV } from "../core/constants.js";
import type { Logger } from "../core/logger.js";
import type { BridgeNode } from "../core/node.js";
import { AGENT_KINDS, BROADCAST, isQuietMessage, type BridgeMessage } from "../core/protocol.js";
import { inboxAlertSessionKey, type InboxAlertDecision, type SessionInboxAlerts } from "../core/inbox-alert-policy.js";

/** Collect bursts of messages into one wake-up. */
export const WAKE_DEBOUNCE_MS = 1_500;
export const QUEUE_TIMEOUT_MS = 30_000;
/**
 * Prompt for the queued turn. The actual messages are injected by the UserPromptSubmit hook when that
 * turn starts, so this stays short and free of shell metacharacters.
 */
export const WAKE_PROMPT =
  "agent-bridge: new message(s) from peer agents arrived. They are attached to this turn; read them and handle them, answering with the agent-bridge send tool.";

export type Activity = "busy" | "idle";

/**
 * `codex queue` submits thread/queue/add to the existing app-server. An attached TUI consumes
 * that queue; success alone proves acceptance, never a started turn or inbox consumption.
 */
export class CodexWaker {
  private state: Activity = "idle";
  private threadId: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;
  /** Bumped on every activity report, so a finishing wake-up can tell whether hooks reported since it began. */
  private reports = 0;
  private arrivals = 0;
  private stopped = false;
  private readonly messageListener = (m: BridgeMessage) => this.onMessage(m);
  private readonly waitsListener = () => { if (this.idleWithMail()) this.schedule(); };

  constructor(
    private readonly node: BridgeNode,
    private readonly cfg: BridgeConfig,
    private readonly log: Logger,
    private readonly timings = { debounceMs: WAKE_DEBOUNCE_MS, queueTimeoutMs: QUEUE_TIMEOUT_MS },
    private readonly alerts?: SessionInboxAlerts,
  ) {
    node.on("message", this.messageListener);
    node.on("notification_waits_changed", this.waitsListener);
  }

  setThreadId(id: string | null): void {
    if (!id) { this.threadId = null; this.refreshAlerts(); return; }
    if (id && id !== this.threadId) {
      this.threadId = id;
      this.log.debug("codex thread id learned", { threadId: id });
      this.refreshAlerts();
    }
  }

  /** Participation owner calls after opt-in/out/disconnect or confirmed manual consumption. */
  refreshAlerts(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.idleWithMail()) this.schedule();
  }

  /** Removes this waker's listeners/timer only; never interrupts another session or native turn. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.node.off("message", this.messageListener);
    this.node.off("notification_waits_changed", this.waitsListener);
  }

  setActivity(state: Activity): void {
    this.state = state;
    this.reports++;
    if (state === "idle" && this.hasWakeableMail()) this.schedule();
  }

  private wakeableMail(): BridgeMessage[] {
    return this.node.unread().filter((m) => m.hop < this.cfg.maxHops && !isQuietMessage(m) &&
      (this.node.autoWakeEnabled || (m.from.id.startsWith("job:") && m.conversationId.endsWith(":fallback")) ||
        (!m.conversationId.endsWith(":note") && (this.node.isNotificationAwaited(m) ||
        (this.cfg.wakeOnDirect && (m.to === BROADCAST || (!(AGENT_KINDS as readonly string[]).includes(m.to) &&
          (m.to === this.node.name || m.to === this.node.id || m.recipient === this.node.name))))))));
  }

  private alertDecision(reserve = false): InboxAlertDecision {
    if (this.stopped || !this.alerts) return { allowed: false, reason: "disabled" };
    try {
      const { policy, sessionId, settings } = this.alerts;
      const key = sessionId();
      if (!key || key !== inboxAlertSessionKey("codex", this.threadId)) return { allowed: false, reason: "identity" };
      return policy[reserve ? "reserve" : "inspect"](key, this.wakeableMail(), settings());
    } catch { return { allowed: false, reason: "storage" }; }
  }

  private hasWakeableMail(): boolean {
    const decision = this.alertDecision();
    return decision.allowed || decision.reason === "cooldown";
  }

  private idleWithMail(): boolean {
    return this.state === "idle" && this.hasWakeableMail();
  }

  private onMessage(m: BridgeMessage): void {
    if (isQuietMessage(m)) return;
    if (m.hop >= this.cfg.maxHops) {
      this.log.info("not waking codex: hop limit reached", { id: m.id, hop: m.hop });
      return;
    }
    this.arrivals++;
    if (this.idleWithMail()) this.schedule();
  }

  private schedule(): void {
    if (this.stopped || this.timer || this.inFlight || !this.threadId) return;
    const decision = this.alertDecision();
    if (!decision.allowed && decision.reason !== "cooldown") return;
    // Clock rollback can put a persisted deadline beyond Node's timer range. Never let
    // setTimeout overflow to 1ms and create a new policy-check loop.
    const delay = Math.min(2_147_483_647, decision.allowed ? this.timings.debounceMs :
      Math.max(this.timings.debounceMs, (decision.retryAt ?? Date.now()) - Date.now()));
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.wake();
    }, delay);
    this.timer.unref();
  }

  private async wake(): Promise<void> {
    if (!this.idleWithMail()) return;
    if (!this.threadId) {
      this.log.warn("cannot auto-wake codex: thread id unknown until the session makes its first agent-bridge call");
      return;
    }
    // Persist IDs and charge the unanswered/window budget BEFORE touching the queue transport.
    // A failed/unknown queue outcome is still an attempt, never permission to retry these IDs.
    const decision = this.alertDecision(true);
    if (!decision.allowed) {
      if (decision.reason === "cooldown") this.schedule();
      return;
    }
    this.inFlight = true;
    this.state = "busy";
    const reportsAtStart = this.reports;
    const arrivalsAtStart = this.arrivals;
    // The queued turn can start (and even end) while `codex queue` still runs. Hooks then report the real
    // state, which must win over our guess: a failed queue call only resets to idle if nobody reported since.
    const failed = () => {
      if (this.reports === reportsAtStart) this.state = "idle";
    };
    try {
      const res = await runProcess({
        bin: this.cfg.codexBin,
        args: ["queue", "--thread", this.threadId, "--message", WAKE_PROMPT,
          ...(this.cfg.codexWakeRemote ? ["--remote", this.cfg.codexWakeRemote] : []),
          ...(this.cfg.codexWakeRemoteAuthTokenEnv ? ["--remote-auth-token-env", this.cfg.codexWakeRemoteAuthTokenEnv] : [])],
        stdin: "",
        cwd: this.node.cwd,
        timeoutMs: this.timings.queueTimeoutMs,
        env: { ...process.env, [ENV.internal]: "1" },
        log: this.log,
      });
      if (res.code === 0) this.log.info("codex accepted queued wake message; turn and consumption unconfirmed", { threadId: this.threadId });
      else {
        failed();
        this.log.warn("codex queue failed", { code: res.code, stderr: res.stderr.slice(-1000) });
      }
    } catch (err) {
      failed();
      this.log.warn("codex queue failed", { err: (err as Error).message });
    } finally {
      this.inFlight = false;
      // Queue acceptance is not a host activity report. Without hooks, retaining this guess forever
      // strands every later message even after the native turn ends. A new arrival may queue again;
      // this does not retry existing mail, and an explicit busy report still wins.
      if (this.reports === reportsAtStart) this.state = "idle";
      // Catch up only on fresh IDs. The durable guard rejects this attempt's IDs even when
      // idle hooks fired while the queue call ran, or its delivery outcome is unknown.
      if ((this.reports !== reportsAtStart || this.arrivals !== arrivalsAtStart) && this.idleWithMail()) this.schedule();
    }
  }
}
