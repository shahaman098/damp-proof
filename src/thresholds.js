// All screening thresholds and operational limits live here. See method.html.
export const THRESHOLDS = Object.freeze({
  // ISO 13788:2012 §5.3: 0.8 is a MONTHLY MEAN criterion, not an hourly diagnosis.
  // https://cdn.standards.iteh.ai/samples/51615/261e3f395b8a425983c1eb1a5f05d3ca/ISO-13788-2012.pdf
  surfaceRiskRH: 80,
  // BRE-authored EWI guidance, p.11, citing BRE IP 1/06. A comparison, not a survey.
  // https://aecb.net/wp-content/uploads/2024/11/BRE-White-Paper_EWI-2.pdf
  wallFactor: 0.75,
  // Our conservative screening judgement: reject near-equal or reversed temperatures.
  // Formula context: https://www.schoeck.com/en-gb/building-regulations
  minTemperatureDifference: 5,
  // Older ISO classes, Francisco et al. (2010), Table 1 / Figure 1, p.2.
  // https://web.ornl.gov/sci/buildings/conf-archive/2010%20B11%20papers/140_Francisco.pdf
  // Pa at <=0°C, declining linearly to zero at 20°C. "Typical home" is our
  // interpretation of class 3, not a population average. 2012 may use class 2.
  class3UpperPa: 810,
  class4UpperPa: 1080,
  classPlateauTemperature: 0,
  classZeroTemperature: 20,
  // Our guard: from 18°C the class comparison is too near its zero endpoint.
  // This guard is not an ISO threshold. Framework: Francisco et al., URL above.
  classComparisonMaxTemperature: 18,
  // Our approximate-month warning, not proof of representative sampling.
  // Monthly-mean basis: ISO 13788:2012 §5.3, URL above.
  approximateMonthDays: 30,
  // Our sampling judgement; spot readings cannot establish exposure duration.
  // https://www.gov.uk/government/publications/damp-and-mould-understanding-and-addressing-the-health-risks-for-rented-housing-providers
  minimumReadings: 3,
  minimumFlaggedReadings: 2,
  recurringFraction: 0.5,
  // Magnus over water validity range, Sensirion application note, section 2.
  // https://irtf.ifa.hawaii.edu/~tcs3/tcs3/Misc/Dewpoint_Calculation_Humidity_Sensor_E.pdf
  minTemperature: -45,
  maxTemperature: 60,
  // Definition of RH and saturation. Values above 100 may be calculated at a surface,
  // but are not accepted as instrument input. https://www.schoeck.com/en-gb/building-regulations
  minRH: 0,
  maxRH: 100,
  // Our API routing choice within documented 92-day past forecast availability.
  // https://open-meteo.com/en/docs ; archive lag: /en/docs/historical-weather-api
  recentWeatherDays: 5,
  // Our usability limits: bound browser work and API date ranges, not scientific rules.
  // API context: https://open-meteo.com/en/docs
  maxReadings: 168,
  maxDateSpanDays: 31,
  maxCSVBytes: 100000,
  requestTimeoutMs: 15000,
  // Our print layout limit. Remaining data are exported, never silently discarded.
  // Print context: https://developer.mozilla.org/en-US/docs/Web/CSS/@page
  printRows: 12
});

export function humidityClassLimits(outdoorTemp) {
  if (!Number.isFinite(outdoorTemp) || outdoorTemp < THRESHOLDS.minTemperature || outdoorTemp > THRESHOLDS.maxTemperature) return null;
  const scale = Math.max(0, Math.min(1, (THRESHOLDS.classZeroTemperature - outdoorTemp) /
    (THRESHOLDS.classZeroTemperature - THRESHOLDS.classPlateauTemperature)));
  return {
    typicalHPa: THRESHOLDS.class3UpperPa * scale / 100,
    highHPa: THRESHOLDS.class4UpperPa * scale / 100,
    meaningful: outdoorTemp < THRESHOLDS.classComparisonMaxTemperature
  };
}
