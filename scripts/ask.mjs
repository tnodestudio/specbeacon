// Questions in the terminal. Without one (CI, an agent) there is nobody to ask, and the commands stop and say what to run.
import { createInterface } from 'node:readline/promises'

export const inTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY)

/** Asks one question and gives the trimmed answer. Ctrl+C or Ctrl+D is an error, so the command stops. */
export async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await new Promise((resolve, reject) => {
      const cancelled = () => reject(new Error('cancelled.'))
      rl.once('SIGINT', cancelled).once('close', cancelled)
      rl.question(question).then((a) => resolve(a.trim()), reject)
    })
  } finally {
    rl.close()
  }
}

/** A yes or no question; Enter is yes. */
export async function yes(ask, question) {
  for (;;) {
    const a = (await ask(`${question} [Y/n] `)).toLowerCase()
    if (['', 'y', 'yes'].includes(a)) return true
    if (['n', 'no'].includes(a)) return false
  }
}
