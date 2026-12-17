/**
 * Shared kitchen phone.
 *
 * The phone is paired once by a manager and then keeps a device session that can only read. Every change
 * (validating a cleaning, a temperature, a label, a count…) is signed by a person: they tap their name and
 * type their PIN, and the change goes out with their own short session, so "Validé par" carries their name.
 * The person stays selected for a few minutes after their last change, then the phone asks again.
 */
import { translate } from "./i18n";

export type KitchenPerson = {
  id: string;
  firstName: string;
  lastName: string;
  token: string;
  expiresAt: number;
};

/** Minutes a person stays selected after their last change on the shared phone. */
export const PERSON_IDLE_MS = 3 * 60 * 1000;

export class KitchenCancelled extends Error {
  constructor() {
    super(translate("kitchen.cancelled"));
  }
}

type PersonPrompt = () => Promise<KitchenPerson | null>;

let kitchenMode = false;
let person: KitchenPerson | null = null;
let lastActivity = 0;
let prompt: PersonPrompt | null = null;
let pending: Promise<KitchenPerson> | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function subscribeKitchen(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setKitchenMode(enabled: boolean) {
  kitchenMode = enabled;
  if (!enabled) person = null;
  emit();
}

export function isKitchenMode(): boolean {
  return kitchenMode;
}

/** The selected person, or null when nobody is selected or their time is over. */
export function currentPerson(): KitchenPerson | null {
  if (!person) return null;
  const now = Date.now();
  if (now >= person.expiresAt || now - lastActivity > PERSON_IDLE_MS) {
    person = null;
    emit();
    return null;
  }
  return person;
}

export function setPerson(next: KitchenPerson) {
  person = next;
  lastActivity = Date.now();
  emit();
}

export function clearPerson() {
  if (!person) return;
  person = null;
  emit();
}

export function touchPerson() {
  if (person) lastActivity = Date.now();
}

export function registerPersonPrompt(next: PersonPrompt | null) {
  prompt = next;
}

/**
 * The person who signs the change: the one already selected, or the one chosen now on the PIN screen.
 * Several changes started together share one PIN screen.
 */
export async function requirePerson(): Promise<KitchenPerson> {
  const active = currentPerson();
  if (active) {
    touchPerson();
    return active;
  }
  if (!prompt) throw new KitchenCancelled();
  if (!pending) {
    const ask = prompt;
    pending = ask()
      .then((chosen) => {
        if (!chosen) throw new KitchenCancelled();
        setPerson(chosen);
        return chosen;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}
