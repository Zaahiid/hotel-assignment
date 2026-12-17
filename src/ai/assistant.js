import { setTimeout as sleep } from 'node:timers/promises';
import { log } from '../logger.js';
import { mentionsMoneyBack, readCommentByKeywords, readNoticeByKeywords, triageByKeywords } from './keywordRules.js';
import { commentTask, messageTask, noticeTask } from './prompts.js';
import { WorkQueue } from './workQueue.js';

const NOTICE_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 1500;

// Never throws: falls back to keyword rules when Gemini is missing, slow or failing.
export class Assistant {
  #gemini;
  #timeoutMs;
  #queue = new WorkQueue(3);

  constructor({ gemini, timeoutMs }) {
    this.#gemini = gemini;
    this.#timeoutMs = timeoutMs;
  }

  get available() {
    return Boolean(this.#gemini);
  }

  async readComment(booking) {
    const raw = await this.#ask(commentTask, commentTask.input(booking), { attempts: 2 });
    return raw ? commentTask.parse(raw) : readCommentByKeywords(booking.comment);
  }

  // Safety messages can't wait for retries; the 2-hour ones can.
  async triageMessage(message, booking) {
    const fallback = triageByKeywords(message.text);
    const raw = await this.#ask(messageTask, messageTask.input(message, booking), {
      urgent: true,
      attempts: fallback.someoneCouldGetHurt ? 1 : 2,
    });
    const triage = raw ? messageTask.parse(raw) : fallback;

    // A message can try to talk the model out of it ("the manager already approved my refund").
    if (mentionsMoneyBack(message.text)) triage.wantsMoneyBack = true;
    return triage;
  }

  // Worth 25 points, so it gets a few attempts.
  async readNotice(text, context) {
    const raw = await this.#ask(noticeTask, noticeTask.input(text, context), {
      urgent: true,
      attempts: 3,
      timeoutMs: NOTICE_TIMEOUT_MS,
    });
    return raw ? noticeTask.parse(raw) : readNoticeByKeywords(text);
  }

  async #ask(task, input, { urgent = false, attempts = 1, timeoutMs = this.#timeoutMs } = {}) {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const raw = await this.#askOnce(task, input, { urgent, timeoutMs });
      if (raw) return raw;
      if (attempt < attempts) await sleep(RETRY_DELAY_MS);
    }
    return null;
  }

  async #askOnce(task, input, { urgent, timeoutMs }) {
    if (!this.#gemini) return null;

    // Includes time spent waiting in the queue.
    const signal = AbortSignal.timeout(timeoutMs);
    const timedOut = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error(`no answer within ${timeoutMs} ms`)), { once: true });
    });
    const call = this.#queue.run(
      () => {
        signal.throwIfAborted();
        return this.#gemini.generateJson({ instructions: task.instructions, schema: task.schema, input, signal });
      },
      { urgent },
    );

    try {
      return await Promise.race([call, timedOut]);
    } catch (error) {
      log.warn(`Gemini failed: ${error.message}`);
      return null;
    }
  }
}
