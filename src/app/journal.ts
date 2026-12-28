/** The last things that happened, for reporting a problem. Only the names below and times: never sound or words. */
export type Note = 'opened' | 'refused' | 'started' | 'paused' | 'resumed' | 'finished' | 'sent' | 'answered' | 'dropped' | 'echo' | 'noise'
  | 'speaking' | 'spoken' | 'broke' | 'second' | 'silent' | 'limit' | 'offline' | 'unheard' | 'failed' | 'locked' | 'call' | 'microphone' | 'hidden' | 'back' | 'returned' | 'ended';

const KEPT = 300;

export class Journal {
  private readonly notes: string[] = [];
  private readonly began = performance.now();

  note(note: Note, ms?: number) { this.add(ms === undefined ? note : `${note} ${Math.round(ms)}ms`); }

  /** Something nobody expected. Its kind and place only: a message could hold words. */
  crash(error: unknown) {
    const {name, stack = ''} = error instanceof Error ? error : {name: typeof error};
    this.add(`crash ${/^\w+$/.test(name) ? name : 'Error'} ${/[\w-]+\.[jt]s:\d+:\d+/.exec(stack)?.[0] ?? ''}`);
  }

  private add(what: string) {
    this.notes.push(`${((performance.now() - this.began) / 1000).toFixed(1)} ${what}`);
    if (this.notes.length > KEPT) this.notes.shift();
  }

  text() { return ['ALO ' + VERSION, new Date().toISOString(), navigator.userAgent, `${innerWidth}x${innerHeight}`, ...this.notes].join('\n'); }

  /** Lets the person choose where the report goes. Nothing is sent by itself. */
  async share() {
    const text = this.text(), file = new File([text], 'alo-report.txt', {type: 'text/plain'});
    try {
      if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files: [file]})) return await navigator.share({files: [file]});
    } catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return; }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file); link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }
}
