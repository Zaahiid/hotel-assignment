// Runs a few tasks at a time. Urgent ones jump the queue.
export class WorkQueue {
  #concurrency;
  #running = 0;
  #waiting = [];

  constructor(concurrency) {
    this.#concurrency = concurrency;
  }

  run(task, { urgent = false } = {}) {
    return new Promise((resolve, reject) => {
      const job = { task, resolve, reject };
      if (urgent) this.#waiting.unshift(job);
      else this.#waiting.push(job);
      this.#startNext();
    });
  }

  #startNext() {
    while (this.#running < this.#concurrency && this.#waiting.length > 0) {
      const job = this.#waiting.shift();
      this.#running++;
      Promise.resolve()
        .then(job.task)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.#running--;
          this.#startNext();
        });
    }
  }
}
