export function memberGreeting(hour, addingAccount) {
  if (addingAccount) return 'Welcome. Add another account.';
  if (hour >= 5 && hour < 12) return 'Good morning.';
  if (hour >= 12 && hour < 18) return 'Hello. Good to see you.';
  if (hour >= 18 && hour < 22) return 'Good evening.';
  return 'A quiet night. Welcome.';
}
