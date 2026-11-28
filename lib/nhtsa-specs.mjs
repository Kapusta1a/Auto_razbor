const text = value => {
  const result = String(value ?? "").trim();
  return result && result !== "0" ? result : null;
};
const number = value => {
  if (value == null || value === "") return null;
  const parsed = Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export function normalizeNhtsaVinResult(row, requestedVin, requestedYear) {
  if (!row || typeof row !== "object") throw new Error("NHTSA не вернул данные по VIN");
  const errors = text(row.ErrorCode);
  const errorCodes = errors ? errors.split(/[,; ]+/).map(Number).filter(Number.isFinite) : [];
  const warnings = [];
  if (errorCodes.some(code => code > 0)) warnings.push(text(row.ErrorText) || "NHTSA сообщил об ошибках декодирования VIN");
  const candidate = {
    market: "США / данные NHTSA",
    variant: [text(row.ModelYear) || String(requestedYear), text(row.Make), text(row.Model), text(row.Trim), text(row.Series)].filter(Boolean).join(" "),
    make: text(row.Make),
    model: text(row.Model),
    modelYear: number(row.ModelYear) || Number(requestedYear),
    trim: text(row.Trim),
    series: text(row.Series),
    bodyClass: text(row.BodyClass),
    engine: text(row.EngineModel),
    engineConfiguration: text(row.EngineConfiguration),
    engineCylinders: number(row.EngineCylinders) || number(row.EngineNumberOfCylinders),
    displacementL: number(row.DisplacementL),
    powerHp: number(row.EngineHP),
    powerKw: number(row.EngineKW),
    fuel: text(row.FuelTypePrimary),
    transmission: text(row.TransmissionStyle),
    transmissionSpeeds: number(row.TransmissionSpeeds),
    drivetrain: text(row.DriveType),
    wheelbaseMm: number(row.WheelBase),
    curbWeightKg: number(row.CurbWeightKG),
    plantCountry: text(row.PlantCountry),
    vin: requestedVin
  };
  for (const key of Object.keys(candidate)) if (candidate[key] == null) delete candidate[key];
  return {
    provider: "NHTSA vPIC VIN Decoder",
    sourceUrl: "https://vpic.nhtsa.dot.gov/api/",
    status: warnings.length ? "needs-review" : "decoded",
    warnings,
    candidate
  };
}
