// SIRET: 14 digits whose control key is right. Same rule as public.siret_key_valid (migration
// 20261226120002): Luhn, and for the establishments of La Poste (SIREN 356000000) a sum of digits
// that is a multiple of 5.
export const SIRET_INVALID_MESSAGE = "Ce SIRET n’est pas valide : vérifiez les 14 chiffres.";

export function isValidSiret(value: string): boolean {
  if (!/^\d{14}$/.test(value) || value === "00000000000000") return false;
  let luhn = 0, plain = 0;
  for (let i = 0; i < 14; i++) {
    const digit = value.charCodeAt(i) - 48;
    plain += digit;
    // Even length: every digit in odd position (from the left) is doubled.
    luhn += i % 2 === 1 ? digit : digit > 4 ? digit * 2 - 9 : digit * 2;
  }
  return luhn % 10 === 0 || (value.startsWith("356000000") && plain % 5 === 0);
}

/** 123 456 789 01234, for reading and checking against a register. */
export function formatSiret(value: string): string {
  return /^\d{14}$/.test(value) ? `${value.slice(0, 3)} ${value.slice(3, 6)} ${value.slice(6, 9)} ${value.slice(9)}` : value;
}
