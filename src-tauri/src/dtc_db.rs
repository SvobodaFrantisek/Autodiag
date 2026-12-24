/// Decodes a pair of SAE J2012 / OBD-II DTC bytes into P/C/B/U + 4 hex characters.
/// Returns None for empty padding (0x00, 0x00).
pub fn decode_obd_dtc_bytes(b1: u8, b2: u8) -> Option<String> {
    if b1 == 0 && b2 == 0 {
        return None;
    }
    let prefix = match (b1 >> 6) & 0x03 {
        0 => 'P',
        1 => 'C',
        2 => 'B',
        _ => 'U',
    };
    let d1 = (b1 >> 4) & 0x03;
    let d2 = b1 & 0x0F;
    let d3 = (b2 >> 4) & 0x0F;
    let d4 = b2 & 0x0F;
    Some(format!("{prefix}{d1}{d2:X}{d3:X}{d4:X}"))
}

/// Returns (Czech title, severity label) for common VAG/OBD-II diagnostic trouble codes.
pub fn lookup_dtc_cs(code: &str) -> (&'static str, &'static str) {
    match code.to_ascii_uppercase().as_str() {
        "P0299" => ("Nízký plnicí tlak turbodmychadla", "Vysoká"),
        "P0234" => ("Vysoký plnicí tlak turbodmychadla (přebíjení)", "Vysoká"),
        "P0401" => ("Nedostatečný průtok ventilu EGR", "Střední"),
        "P0402" => ("Nadměrný průtok ventilu EGR", "Střední"),
        "P0403" => ("Obvod ovládání ventilu EGR — závada", "Střední"),
        "P0101" => ("Váha vzduchu (MAF) — nesmyslný signál / rozsah", "Střední"),
        "P0102" => ("Váha vzduchu (MAF) — nízký signál", "Střední"),
        "P0113" => ("Snímač teploty nasávaného vzduchu — vysoký signál", "Střední"),
        "P0115" => ("Snímač teploty chladicí kapaliny — závada obvodu", "Střední"),
        "P0128" => ("Teplota chladicí kapaliny pod provozní mezí", "Nízká"),
        "P0171" => ("Chudá palivová směs (1. řada válců)", "Střední"),
        "P0172" => ("Bohatá palivová směs (1. řada válců)", "Střední"),
        "P0087" => ("Příliš nízký tlak paliva v railu", "Vysoká"),
        "P0088" => ("Příliš vysoký tlak paliva v railu", "Vysoká"),
        "P0300" => ("Zjištěny náhodné výpadky zapalování/spalování", "Vysoká"),
        "P0301" => ("Výpadek spalování — 1. válec", "Vysoká"),
        "P0302" => ("Výpadek spalování — 2. válec", "Vysoká"),
        "P0303" => ("Výpadek spalování — 3. válec", "Vysoká"),
        "P0304" => ("Výpadek spalování — 4. válec", "Vysoká"),
        "P0420" => ("Nízká účinnost katalyzátoru (1. řada)", "Střední"),
        "P0562" => ("Nízké napájecí napětí systému", "Střední"),
        "P2002" => ("Účinnost filtru pevných částic (DPF) pod prahem", "Vysoká"),
        "P2452" => ("Snímač diferenčního tlaku DPF — závada obvodu", "Střední"),
        "P2453" => ("Snímač diferenčního tlaku DPF — nesmyslný rozsah", "Střední"),
        "P2463" => ("Filtr pevných částic (DPF) — nadměrné zanesení sazemi", "Vysoká"),
        "U0100" => ("Ztráta komunikace s řídicí jednotkou motoru (ECM)", "Vysoká"),
        "U0121" => ("Ztráta komunikace s jednotkou ABS/ESP", "Vysoká"),
        _ => ("Chybový kód zaznamenaný řídicí jednotkou", "Střední"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_standard_dtc_bytes() {
        assert_eq!(decode_obd_dtc_bytes(0x02, 0x99).as_deref(), Some("P0299"));
        assert_eq!(decode_obd_dtc_bytes(0x04, 0x01).as_deref(), Some("P0401"));
        assert_eq!(decode_obd_dtc_bytes(0x41, 0x23).as_deref(), Some("C0123"));
        assert_eq!(decode_obd_dtc_bytes(0x80, 0x10).as_deref(), Some("B0010"));
        assert_eq!(decode_obd_dtc_bytes(0xC1, 0x00).as_deref(), Some("U0100"));
        assert_eq!(decode_obd_dtc_bytes(0x00, 0x00), None);
    }

    #[test]
    fn looks_up_czech_titles() {
        assert_eq!(lookup_dtc_cs("p0299").1, "Vysoká");
        assert!(lookup_dtc_cs("P0401").0.contains("EGR"));
    }
}
