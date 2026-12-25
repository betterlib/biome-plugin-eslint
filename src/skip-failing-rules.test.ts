import { type ESLint, Linter, type Rule } from 'eslint'
import { expect, it, vi } from 'vitest'
import { skipFailingRules } from './skip-failing-rules'
import { trackRules } from './track-rules'

const fail = () => {
  throw new Error('failed')
}

const works: Rule.RuleModule = {
  create: (context) => ({ Program: (node) => context.report({ node, message: 'works' }) }),
}

const lint = (rules: Record<string, Rule.RuleModule>, config: Linter.Config = {}) => {
  const linter = new Linter()
  const verify = vi.fn((ruleFilter: (rule: { ruleId: string }) => boolean) => {
    const options = { filename: 'a.js', ruleFilter }
    return linter.verify(
      'a',
      {
        plugins: { test: { rules } },
        rules: Object.fromEntries(Object.keys(rules).map((name) => [`test/${name}`, 'error'])),
        ...config,
      },
      options,
    )
  })
  return { run: () => skipFailingRules(verify), verify }
}

it('lints once when no rule fails', () => {
  const { run, verify } = lint({ works })

  const { failures, messages } = run()

  expect(failures.size).toBe(0)
  expect(messages.map(({ ruleId }) => ruleId)).toEqual(['test/works'])
  expect(verify).toHaveBeenCalledTimes(1)
})

it('skips every rule that throws, wherever it throws', () => {
  const { run, verify } = lint({
    create: { create: fail },
    works,
    visitor: { create: () => ({ Identifier: fail }) },
    codePath: { create: () => ({ onCodePathStart: fail }) },
    last: { create: fail },
  })

  const { failures, messages } = run()

  expect([...failures.keys()].sort()).toEqual([
    'test/codePath',
    'test/create',
    'test/last',
    'test/visitor',
  ])
  expect(messages.map(({ ruleId }) => ruleId)).toEqual(['test/works'])
  expect(verify).toHaveBeenCalledTimes(5)
})

it('finds all failing plugin rules in one run, also next to a failing rule of ESLint', () => {
  const linter = new Linter()
  const core: ESLint.Plugin = { rules: { stops: { create: () => ({ 'Program:exit': fail }) } } }
  const tracked = trackRules([
    {
      plugins: {
        test: {
          rules: {
            create: { create: fail },
            visitor: { create: () => ({ Identifier: fail }) },
            works,
            last: { create: () => ({ 'Program:exit': fail }) },
          },
        },
      },
      rules: {
        'test/create': 'error',
        'test/visitor': 'error',
        'test/works': 'error',
        'test/last': 'error',
      },
    },
  ])
  // The rules of ESLint itself are not tracked.
  const config = [...tracked, { plugins: { core }, rules: { 'core/stops': 'error' as const } }]
  const verify = vi.fn((ruleFilter: (rule: { ruleId: string }) => boolean) =>
    linter.verify('a', config, { filename: 'a.js', ruleFilter } as Linter.LintOptions),
  )

  const { failures, messages } = skipFailingRules(verify)

  expect([...failures.keys()].sort()).toEqual([
    'core/stops',
    'test/create',
    'test/last',
    'test/visitor',
  ])
  expect(messages.map(({ ruleId }) => ruleId)).toEqual(['test/works'])
  expect(verify).toHaveBeenCalledTimes(3)
})

it('gives up on an error that no rule caused', () => {
  const config = { languageOptions: { parser: { parse: fail } } }
  const thrownBeforeRules = vi.fn(fail)

  expect(lint({ works }, config).run().messages).toMatchObject([{ fatal: true }])
  expect(() => skipFailingRules(thrownBeforeRules)).toThrow('failed')
  expect(thrownBeforeRules).toHaveBeenCalledTimes(1)
})

it('does not blame the rules one by one for an error after they are created', () => {
  const verify = vi.fn((ruleFilter: (rule: { ruleId: string }) => boolean) => {
    for (const ruleId of ['a', 'b', 'c']) ruleFilter({ ruleId })
    return fail()
  })

  expect(() => skipFailingRules(verify)).toThrow('failed')
  expect(verify).toHaveBeenCalledTimes(2)
})
