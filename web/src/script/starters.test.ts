import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { LOOP_RECIPES, defaultScenarioForSource } from './starters'

describe('built-in scenarios', () => {
  for (const recipe of LOOP_RECIPES) {
    it('loads the ' + recipe.id + ' scenario', () => {
      const scenario = parse(recipe.scenarioYaml)
      expect(scenario.messages.length).toBeGreaterThan(0)
      expect(scenario.expect || scenario.expect_ops || scenario.expect_contains).toBeTruthy()
    })
  }
  it('distinguishes the CLI echo from an unasserted sample', () => {
    const echo = defaultScenarioForSource('session.send("echo: " + (msg.text || ""))')
    expect(parse(echo.yaml).expect).toEqual(['echo: hello'])
    const custom = defaultScenarioForSource('import { loops } from "sandclave:loops/v1"; loops.onText(handle)')
    expect(parse(custom.yaml).expect).toBeUndefined()
  })
  it('keeps the starter after introducing a custom handler', () => {
    expect(defaultScenarioForSource('loops.respond(msg)').id).toBe('history')
    expect(defaultScenarioForSource('loops.execute(msg.text)').id).toBe('task')
  })
})
