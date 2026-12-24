# Autodiag — Diagnostika vozidla pro Windows

Samostatná desktopová aplikace postavená na **Tauri v2** (malý instalátor, nízká spotřeba RAM i na slabších PC) se vzhledem Apple Light a pracovním postupem známým z VCDS.

## Co aplikace obsahuje (vše v jednom instalátoru)
- Kompletní Windows instalátor `Autodiag_1.0.0_x64-setup.exe` s vestavěným zavaděčem **WebView2** (na cílovém PC není potřeba instalovat Node.js, Python ani Rust).
- Klasické záložky diagnostiky: **Auto-Scan**, **Výběr jednotky**, **Jednotka (`02 / 08 / 15 / 03 / 04 / 10`)**, **Servisní funkce**, **Protokoly**, **Chat** a **Nastavení**.
- **USB sériová vrstva (Rust):** automatická detekce COM portů, podpora `ELM327 / vLinker`, základní detekce a sonda pro `Autocom CDP+ USB`, plus vestavěný `Simulátor` pro vyzkoušení bez auta.
- **Bezpečnostní pojistka vynucená přímo v jádru aplikace (pouze 2 režimy, žádný Full Access):**
  1. **`Pouze čtení` (výchozí):** AI smí pouze vyčítat data a vysvětlovat. Jakýkoli zápis, mazání závad nebo test akčních členů je natvrdo zablokován.
  2. **`Zeptat se před akcí`:** před každým zásahem AI vyhledá ověřené postupy na internetu, zobrazí dialog se všemi podmínkami, možnými riziky a postupem a akci provede **teprve poté**, co zaškrtnete souhlas a kliknete na **Potvrdit a provést akci** (jednorázový potvrzovací token).
- **Bezpečné uložení Gemini API klíče** ve správci pověření Windows (**Windows Credential Manager**). Nikdy se neukládá v prostém textu do nastavení ani do exportovaných protokolů.

## Instalace pro uživatele
1. Stáhněte soubor **`Autodiag_1.0.0_x64-setup.exe`** ze sekce **Releases** na GitHubu.
2. Spusťte instalátor. Pokud Windows zobrazí modrou hlášku **SmartScreen** (u nepodepsané aplikace), klikněte na **Další informace → Přesto spustit**.
3. Pro kabel **`Autocom CDP+ USB` (`VID_0403&PID_D6DA`)** je potřeba mít nainstalovaný ovladač **FTDI VCP**, aby se kabel přihlásil jako sériový `COM` port. Aplikace vás na chybějící ovladač sama upozorní v **Nastavení**.

## Nastavení Gemini API a bezpečnosti
1. Otevřete záložku **Nastavení → GEMINI API**.
2. Vložte svůj klíč z `aistudio.google.com`, klikněte na **Uložit** a případně na **Ověřit klíč**.
3. V sekci **Nastavení → BEZPEČNOST** ponechte **`Pouze čtení`** nebo přepněte na **`Zeptat se před akcí`**. Volba **`Vyhledávání ověřených postupů na internetu`** je ve výchozím stavu zapnutá a přidává pod odpovědi zdroje.

## Jak projekt nahrát na GitHub a automaticky vydat instalátor
Vytvořte na GitHubu nový prázdný repozitář (bez README) a v této složce spusťte:

```powershell
git remote add origin https://github.com/SvobodaFrantisek/Autodiag.git
git push -u origin main
git tag v1.0.0
git push origin v1.0.0
```

GitHub Actions (`.github/workflows/release.yml`) následně automaticky spustí testy, sestaví `Autodiag_1.0.0_x64-setup.exe` a zveřejní ho v sekci **Releases**.

## Lokální sestavení
```powershell
npm install
cargo test --manifest-path src-tauri/Cargo.toml
npm run build:win
```
Hotový instalátor vznikne v `src-tauri/target/release/bundle/nsis/Autodiag_1.0.0_x64-setup.exe`.
