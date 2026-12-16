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
  it('keeps the starter after introducing a custom handler', () => {
    expect(defaultScenarioForSource('loops.respond(msg)').id).toBe('history')
    expect(defaultScenarioForSource('loops.execute(msg.text)').id).toBe('task')
  })
})
