import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { ciMessage, ciVerdict, heredocWritesCodeWithBackslash, mutationVerdict, replaceOnce } from '../hooks/assist'

test('ci-status lines are read as green, red or pending, and anything else as unknown', () => {
  expect(ciVerdict('aff79dc (aff79dc4700b014fed6f69a8536a34254785e4cb): green\n  CI: completed/success')).toBe('green')
  expect(ciVerdict('2514793 (25147931a393fd8de08971be7d0a266893d11cb5): red\n    failure platform')).toBe('red')
  expect(ciVerdict('cd9cf7e (cd9cf7ec1270be9697dc9f95f2f0a1d8f55bf86b): pending')).toBe('pending')
  expect(ciVerdict('devctl: rate limited')).toBeUndefined()
})

test('a red CI message names each failing job, a green one only the commit', () => {
  const red = '2514793 (25147931a393fd8de08971be7d0a266893d11cb5): red\n  CI: completed/failure https://x\n' +
    '    failure platform: Platform tests\n    failure web: Web tests\n    did not run: llm\n'
  expect(ciMessage('25147931a393fd8de', 'red', red)).toBe('CI 25147931: red — failure platform: Platform tests; failure web: Web tests')
  expect(ciMessage('aff79dc4700b014f', 'green', 'aff79dc (aff79dc4700b014f): green')).toBe('CI aff79dc4: green')
})

test('a heredoc that writes a code file with a doubled backslash in its body is caught, either redirect order', () => {
  expect(heredocWritesCodeWithBackslash("cat > /tmp/m.mjs <<'EOF'\nconst r = '\\\\d+'\nEOF")).toBe(true)
  expect(heredocWritesCodeWithBackslash("cat <<'EOF' > scratch/fake.sh\necho \"a\\\\nb\"\nEOF")).toBe(true)
  expect(heredocWritesCodeWithBackslash("tee -a x.go <<EOF\ns := \"\\\\t\"\nEOF")).toBe(true)
})

test('a single backslash reaches the file intact, so it is left alone', () => {
  expect(heredocWritesCodeWithBackslash("cat > /tmp/m.mjs <<'EOF'\nconst r = /\\d+/\nEOF")).toBe(false)
  expect(heredocWritesCodeWithBackslash("cat > x.py <<'EOF'\nprint('a\\nb')\nEOF")).toBe(false)
})

test('a heredoc without a backslash, into a non-code file, or feeding a command is left alone', () => {
  expect(heredocWritesCodeWithBackslash("cat > /tmp/m.mjs <<'EOF'\nconst a = 1\nEOF")).toBe(false)
  expect(heredocWritesCodeWithBackslash("cat > notes.txt <<'EOF'\na\\b\nEOF")).toBe(false)
  expect(heredocWritesCodeWithBackslash("git commit -q -F - <<'EOF'\nfix: keep \\n in messages\nEOF")).toBe(false)
  expect(heredocWritesCodeWithBackslash("git commit -F - <<'EOF'\ndocs: cat > a.ts <<X used to halve \\\\ here\nEOF")).toBe(false)
  expect(heredocWritesCodeWithBackslash('echo "a\\b" > x.ts')).toBe(false)
})

test('a snippet that occurs exactly once is replaced', () => {
  expect(replaceOnce('a < b; c', '<', '<=')).toBe('a <= b; c')
})

test('a missing, empty or repeated snippet is refused', () => {
  expect(replaceOnce('a < b', '>', '>=')).toEqual({ problem: 'the text to break was not found in the file' })
  expect(replaceOnce('a < b', '', 'x')).toEqual({ problem: 'the text to break was not found in the file' })
  expect(replaceOnce('a < b < c', '<', '<=')).toEqual({
    problem: 'the text to break occurs more than once; give a longer snippet',
  })
})

test('exit 0 is GREEN, a failing test is RED, a compile error is BUILD FAILED', () => {
  expect(mutationVerdict(0, 'ok  pkg 0.1s').verdict).toMatch(/^GREEN/)
  const red = mutationVerdict(1, '=== RUN TestA\n--- FAIL: TestA (0.01s)\n    a_test.go:9: got 1\nFAIL\tpkg\t0.2s')
  expect(red.verdict).toMatch(/^RED/)
  expect(red.summary).toBe('--- FAIL: TestA (0.01s)\nFAIL\tpkg\t0.2s')
  expect(mutationVerdict(1, './a.go:3:2: undefined: x\nFAIL\tpkg [build failed]').verdict).toMatch(/^BUILD FAILED/)
})

const ROOT = 'c:/repo'

const key = (path: string) => path.replace(/\\/g, '/').toLowerCase()

const host = (on: On, files: Record<string, string>, runs: string[][], exitCode = 1) => {
  on('session.root', () => ({ value: ROOT }))
  on('fs.read', (_, e) => {
    const text = Object.entries(files).find(([path]) => key(path) === key(e.path))?.[1]
    return text === undefined ? { deny: 'missing' } : { value: text }
  })
  on('fs.write', (_, e) => {
    const known = Object.keys(files).find(path => key(path) === key(e.path)) ?? e.path
    files[known] = e.text
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const fileText = files[`${ROOT}/a.go`] ?? ''
    return { value: { exitCode: fileText.includes('<=') ? exitCode : 0, stdout: '--- FAIL: TestA (0s)\n',
      stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', (_, e) => ({ result: { stdout: `ran: ${(e as { command?: string }).command ?? ''}`, stderr: '' } }))
}

test('the mutation tool runs the test on the broken file and puts the original back', async ($, on) => {
  const files: Record<string, string> = { [`${ROOT}/a.go`]: 'if a < b {' }
  const runs: string[][] = []
  host(on, files, runs)
  const call = { tool: 'mcp__skillhub-guards__mutation_probe' as const,
    file: 'a.go', find: '<', replace: '<=', argv: ['go', 'test', './...'] }
  const result = await $.tool.call(call as never) as { result: string, isError?: boolean }
  expect(result.result).toMatch(/^RED/)
  expect(result.result).toContain('file restored byte for byte')
  expect(runs).toEqual([['go', 'test', './...'], ['go', 'test', './...']])
  expect(files[`${ROOT}/a.go`]).toBe('if a < b {')
})

test('a probe whose command already fails reports no red and never breaks the file', async ($, on) => {
  const files: Record<string, string> = { [`${ROOT}/a.go`]: 'if a <= b {' }
  const runs: string[][] = []
  host(on, files, runs)
  const call = { tool: 'mcp__skillhub-guards__mutation_probe' as const,
    file: 'a.go', find: '<=', replace: '<', argv: ['go', 'test', './...'] }
  const result = await $.tool.call(call as never) as { result: string, isError?: boolean }
  expect(result.result).toMatch(/^BASELINE NOT GREEN: the command fails before anything is broken \(exit 1\)/)
  expect(result.isError).toBe(true)
  expect(runs).toEqual([['go', 'test', './...']])
  expect(files[`${ROOT}/a.go`]).toBe('if a <= b {')
})

test('a platform go test reaches the shell exactly as it was written', async ($, on) => {
  host(on, {}, [])
  const result = await $.tool.call({ tool: 'Bash', command: 'go -C apps/platform test ./...' }) as
    { result: { stdout: string } }
  expect(result.result.stdout).toBe('ran: go -C apps/platform test ./...')
})
