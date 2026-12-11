// Hier die Werte aus Supabase eintragen: Project Settings → API.
// Solange beide leer sind, läuft die App im Demo-Modus (nur auf diesem Gerät).
// Der "anon public" Schlüssel darf öffentlich sein – geschützt wird über die Sicherheitsregeln in schema.sql.
window.WG_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  // Anmeldung per E-Mail-Link zusätzlich anbieten? Erst auf true setzen, wenn in
  // Supabase ein eigener SMTP-Versand eingerichtet ist (siehe README, Schritt 6).
  emailLogin: false
};
