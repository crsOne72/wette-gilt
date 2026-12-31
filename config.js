// Hier die Werte aus Supabase eintragen: Project Settings → API.
// Solange beide leer sind, läuft die App im Demo-Modus (nur auf diesem Gerät).
// Der "anon public" Schlüssel darf öffentlich sein – geschützt wird über die Sicherheitsregeln in schema.sql.
window.WG_CONFIG = {
  supabaseUrl: 'https://qbnmbghiritvgkvxmogz.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFibm1iZ2hpcml0dmdrdnhtb2d6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwODg0NjQsImV4cCI6MjExMjY2NDQ2NH0.YIkFNMF0AsyHdpVAsWxnRcDGKHhpXOIgFM5H-QUY6WA',
  // true: Neue Leute melden sich mit E-Mail-Link statt nur mit einem Namen an.
  // Erst einschalten, wenn in Supabase ein eigener E-Mail-Versand läuft (siehe README, Schritt 6).
  // Sonst kommt kein Link an und niemand Neues kann mitmachen.
  emailLogin: false
};
