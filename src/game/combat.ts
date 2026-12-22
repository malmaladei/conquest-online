/**
 * Classic Risk dice resolution (up to 3 attacker / 2 defender dice).
 */

export interface DiceOutcome {
  attackerDice: number[];
  defenderDice: number[];
  attackerLosses: number;
  defenderLosses: number;
}

function roll(n: number): number[] {
  return Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 6)).sort((a, b) => b - a);
}

/**
 * One round of dice. `attackingArmies` are the ones sent to the border; the army that has to
 * stay home is already excluded.
 */
export function resolveCombatRound(attackingArmies: number, defenderArmies: number): DiceOutcome {
  const attackerDice = roll(Math.min(3, attackingArmies));
  const defenderDice = roll(Math.min(2, defenderArmies));
  const pairs = Math.min(attackerDice.length, defenderDice.length);
  let attackerLosses = 0;
  let defenderLosses = 0;
  for (let i = 0; i < pairs; i++) {
    if (attackerDice[i] > defenderDice[i]) defenderLosses++;
    else attackerLosses++;
  }
  return { attackerDice, defenderDice, attackerLosses, defenderLosses };
}

/** Which die won each paired comparison (same index = same pair). */
export function dicePairWinners(outcome: DiceOutcome): { attacker: boolean[]; defender: boolean[] } {
  const pairs = Math.min(outcome.attackerDice.length, outcome.defenderDice.length);
  const attacker = outcome.attackerDice.map(() => false);
  const defender = outcome.defenderDice.map(() => false);
  for (let i = 0; i < pairs; i++) {
    if (outcome.attackerDice[i] > outcome.defenderDice[i]) attacker[i] = true;
    else defender[i] = true;
  }
  return { attacker, defender };
}
