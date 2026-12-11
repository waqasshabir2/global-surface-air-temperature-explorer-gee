// ============================================================================
//  GLOBAL SURFACE AIR TEMPERATURE EXPLORER (1981–1999 vs. 2000–2020)
//  ----------------------------------------------------------------------------
//  BEGINNER-FRIENDLY GUIDE TO THIS CODE:
//  Every line below has a simple comment explaining what that single instruction
//  does. You can safely change the values in the "USER SETTINGS" section below
//  (such as the default country or dates) and click "Run" to test your changes.
// ============================================================================


// ============================================================================
//  USER SETTINGS (CHANGE THESE VALUES ANY TIME TO CUSTOMIZE THE APP)
// ============================================================================
var DEFAULT_COUNTRY = 'Turkey';     // Sets the country shown when the app opens ('Turkey' = Türkiye)
var PERIOD_1_START  = '1981-01-01'; // Sets the first day of the 19-year baseline period
var PERIOD_1_END    = '2000-01-01'; // Sets the end cutoff (exclusive, so it stops at Dec 31, 1999)
var PERIOD_2_START  = '2000-01-01'; // Sets the first day of the 21-year comparison period
var PERIOD_2_END    = '2021-01-01'; // Sets the end cutoff (exclusive, so it stops at Dec 31, 2020)
var TAIL_PERCENTILE = 90;           // Sets the percentile cutoff for hotspots (90 = top 10% warming pixels)
var SIGMA_THRESHOLD = 2.0;          // Sets the configurable standard-deviation threshold for anomaly checks


// ============================================================================
//  STEP 1 – DATA & CLIMATE CALCULATION ENGINE
// ============================================================================


// Creates a reusable calculator object for whichever country the user selects
function ClimateExplorer(countryName) {
  // Stores the exact country name used in the GEE boundary table (falls back to DEFAULT_COUNTRY)
  this.countryName = countryName || DEFAULT_COUNTRY;
  // Creates a display label that shows "Türkiye (Turkey)" when Turkey is selected
  this.displayName = (this.countryName === 'Turkey') ? 'Türkiye (Turkey)' : this.countryName;


  // Stores the Google Earth Engine asset ID for the ECMWF ERA5-Land Monthly dataset
  this.datasetId   = 'ECMWF/ERA5_LAND/MONTHLY_AGGR';
  // Stores the exact band name inside ERA5-Land for 2-meter air temperature (in Kelvin)
  this.bandName    = 'temperature_2m';
  // Stores the native nominal pixel spacing in meters (~0.1 degrees = ~11,132 m at the equator)
  this.nativeScale = 11132;


  // Replaces spaces or symbols with underscores so the Google Drive folder name is valid
  this.cleanName   = this.countryName.replace(/[^A-Za-z0-9_]/g, '_');
  // Builds the target Google Drive folder name (e.g., "GEE_Assignment1_Turkey")
  this.driveFolder = 'GEE_Assignment1_' + this.cleanName;


  // Defines color hex codes from cold blue to hot red for mean temperature maps
  this.tempPalette  = ['#313695','#4575b4','#74add1','#abd9e9','#fee090','#fdae61','#f46d43','#d73027','#a50026'];
  // Defines diverging color hex codes (blue = cooling, white = 0.0 °C, red = warming)
  this.diffPalette  = ['#2166ac','#67a9cf','#d1e5f0','#f7f7f7','#fddbc7','#ef8a62','#b2182b'];
  // Defines yellow-to-dark-red color hex codes for 40-year warming trend maps
  this.trendPalette = ['#ffffcc','#ffeda0','#fed976','#feb24c','#fd8d3c','#fc4e2a','#e31a1c','#b10026'];


  // Loads the global international boundary polygons from USDOS LSIB
  var countries = ee.FeatureCollection('USDOS/LSIB_SIMPLE/2017');
  // Filters the global table down to the single country selected by the user
  this.roi      = countries.filter(ee.Filter.eq('country_na', this.countryName));
  // Extracts the geometric shape (polygon outline) of that country
  this.roiGeom  = this.roi.geometry();
  // Computes the country's surface area in square meters (with a 1,000 m error tolerance)
  this.areaM2   = this.roiGeom.area(1000);
  // Picks an analysis pixel size (in meters) bounded between 1,000 m and native 11,132 m
  this.scale    = ee.Number(this.areaM2).sqrt().divide(15).max(1000).min(this.nativeScale).round();


  // Computes a simplification tolerance in meters so province intersections run quickly
  var tol       = ee.Number(this.areaM2).sqrt().multiply(0.005).max(500).min(5000);
  // Creates a simplified version of the country outline for fast province clipping
  var simpleRoi = this.roiGeom.simplify(tol);


  // Loads level-1 administrative boundaries (provinces/states) from FAO GAUL
  this.provinces = ee.FeatureCollection('FAO/GAUL/2015/level1')
    // Keeps only provinces whose bounding box touches the selected country
    .filterBounds(simpleRoi)
    // Removes placeholder polygons that lack an official province name
    .filter(ee.Filter.neq('ADM1_NAME', 'Administrative unit not available'))
    // Calculates what fraction of each province lies inside the country's border
    .map(function(f) {
      var fSimp  = f.geometry().simplify(tol);
      var interA = fSimp.intersection(simpleRoi, tol).area(tol);
      var totalA = fSimp.area(tol).max(1);
      return f.set('overlap_ratio', interA.divide(totalA));
    })
    // Keeps only provinces with >35% of their area inside the country (excludes neighbors)
    .filter(ee.Filter.gt('overlap_ratio', 0.35));


  // Loads monthly ERA5-Land images, selects 2m temperature, and converts Kelvin to Celsius
  this.tempCol = ee.ImageCollection(this.datasetId)
    // Selects only the 2-meter temperature band
    .select(this.bandName)
    // Keeps images from Dec 1980 (needed for Winter 1981 DJF) through Dec 2020
    .filterDate('1980-12-01', PERIOD_2_END)
    // Keeps only image tiles overlapping the selected country
    .filterBounds(this.roiGeom)
    // Subtracts 273.15 from every pixel to convert Kelvin to °C and keeps the timestamp
    .map(function(img) {
      return img.subtract(273.15).rename('temp_C').copyProperties(img, ['system:time_start']);
    });


  // Filters the Celsius collection to the 19-year baseline period (1981–1999)
  this.p1Col   = this.tempCol.filterDate(PERIOD_1_START, PERIOD_1_END);
  // Filters the Celsius collection to the 21-year comparison period (2000–2020)
  this.p2Col   = this.tempCol.filterDate(PERIOD_2_START, PERIOD_2_END);
  // Filters the Celsius collection to the full 40-year study period (1981–2020)
  this.fullCol = this.tempCol.filterDate(PERIOD_1_START, PERIOD_2_END);


  // Averages all 1981–1999 monthly images pixel-by-pixel and clips to the country border
  this.meanP1  = this.p1Col.mean().clip(this.roiGeom).rename('mean_P1_C');
  // Averages all 2000–2020 monthly images pixel-by-pixel and clips to the country border
  this.meanP2  = this.p2Col.mean().clip(this.roiGeom).rename('mean_P2_C');
  // Subtracts Period 1 from Period 2 pixel-by-pixel (ΔT = T_comparison − T_baseline)
  this.diffMap = this.meanP2.subtract(this.meanP1).rename('diff_C');
}


// Computes spatial averages, min/max, percentiles, warming/cooling shares, and elevation fit
ClimateExplorer.prototype.getSpatialStats = function() {
  // Combines mean, min/max, and 2nd/10th/90th/98th percentile reducers into one pass
  var red = ee.Reducer.mean()
    .combine({ reducer2: ee.Reducer.minMax(), sharedInputs: true })
    .combine({ reducer2: ee.Reducer.percentile([2, 10, 90, 98]), sharedInputs: true });


  // Runs the combined reducer across the country for Period 1 (1981–1999)
  var s1 = this.meanP1.reduceRegion({ reducer: red, geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true });
  // Runs the combined reducer across the country for Period 2 (2000–2020)
  var s2 = this.meanP2.reduceRegion({ reducer: red, geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true });
  // Runs the combined reducer across the country for the Difference map (P2 − P1)
  var sd = this.diffMap.reduceRegion({ reducer: red, geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true });


  // Creates a binary mask (1 where warming > 0 °C, 0 elsewhere)
  var warmMask  = this.diffMap.gt(0);
  // Creates a binary mask (1 where cooling < 0 °C, 0 elsewhere)
  var coolMask  = this.diffMap.lt(0);
  // Creates a binary mask of all valid land pixels inside the country
  var validMask = this.diffMap.mask();


  // Counts total valid land pixels in the country
  var totalPx = validMask.reduceRegion({ reducer: ee.Reducer.sum(), geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true }).get('diff_C');
  // Counts how many land pixels experienced warming (> 0 °C)
  var warmPx  = warmMask.reduceRegion({ reducer: ee.Reducer.sum(), geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true }).get('diff_C');
  // Counts how many land pixels experienced cooling (< 0 °C)
  var coolPx  = coolMask.reduceRegion({ reducer: ee.Reducer.sum(), geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true }).get('diff_C');


  // Calculates the average warming (°C) strictly across warmed pixels
  var warmMean = this.diffMap.updateMask(warmMask).reduceRegion({ reducer: ee.Reducer.mean(), geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true }).get('diff_C');
  // Calculates the average cooling (°C) strictly across cooled pixels
  var coolMean = this.diffMap.updateMask(coolMask).reduceRegion({ reducer: ee.Reducer.mean(), geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true }).get('diff_C');


  // Loads MERIT Digital Elevation Model and converts elevation from meters to kilometers
  var elevKm   = ee.Image('MERIT/DEM/v1_0_3').select('dem').divide(1000).clip(this.roiGeom).rename('elev_km');
  // Fits a spatial linear regression between elevation (km) and 2000–2020 mean temperature (°C)
  var lapseFit = ee.Image.cat([elevKm, this.meanP2]).reduceRegion({
    reducer: ee.Reducer.linearFit(), geometry: this.roiGeom, scale: this.scale, maxPixels: 1e9, bestEffort: true
  });


  // Defines an inward buffer distance (up to 30 km) to separate interior land from borders/coasts
  var bufDist   = ee.Number(this.areaM2).sqrt().multiply(0.15).min(30000).multiply(-1);
  // Shrinks the country polygon inward by bufDist to isolate the inland interior
  var innerCore = this.roiGeom.buffer(bufDist);
  // Checks whether the remaining interior polygon is large enough (> 1 km²) to analyze
  var hasCore   = innerCore.area(1000).gt(1e6);


  // Computes mean 2000–2020 temperature inside the inland interior (or null if country is tiny)
  var innerMean = ee.Algorithms.If(
    hasCore,
    this.meanP2.reduceRegion({ reducer: ee.Reducer.mean(), geometry: innerCore, scale: this.scale, maxPixels: 1e9, bestEffort: true }).get('mean_P2_C'),
    null
  );
  // Computes mean warming (P2 − P1) inside the inland interior (or null if country is tiny)
  var innerWarm = ee.Algorithms.If(
    hasCore,
    this.diffMap.reduceRegion({ reducer: ee.Reducer.mean(), geometry: innerCore, scale: this.scale, maxPixels: 1e9, bestEffort: true }).get('diff_C'),
    null
  );


  // Returns all computed spatial metrics in a single server-side dictionary
  return ee.Dictionary({
    p1Mean: s1.get('mean_P1_C_mean'), p1Min: s1.get('mean_P1_C_min'), p1Max: s1.get('mean_P1_C_max'),
    p1P02:  s1.get('mean_P1_C_p2'),   p1P98: s1.get('mean_P1_C_p98'),
    p2Mean: s2.get('mean_P2_C_mean'), p2Min: s2.get('mean_P2_C_min'), p2Max: s2.get('mean_P2_C_max'),
    p2P02:  s2.get('mean_P2_C_p2'),   p2P98: s2.get('mean_P2_C_p98'),
    dMean:  sd.get('diff_C_mean'),    dMin:  sd.get('diff_C_min'),    dMax:  sd.get('diff_C_max'),
    dP10:   sd.get('diff_C_p10'),     dP90:  sd.get('diff_C_p90'),     dP98:  sd.get('diff_C_p98'),
    warmPct:  ee.Number(warmPx).divide(ee.Number(totalPx).max(1)).multiply(100),
    coolPct:  ee.Number(coolPx).divide(ee.Number(totalPx).max(1)).multiply(100),
    warmMean: warmMean,
    coolMean: coolMean,
    elevSlopeCPerKm: lapseFit.get('scale'),
    interiorTempP2:  innerMean,
    interiorWarming: innerWarm,
    bufferKm:        bufDist.abs().divide(1000)
  });
};


// Ranks provinces by temperature and warming, and counts top-10% hotspot pixels per province
ClimateExplorer.prototype.getProvinceRankings = function(p90Threshold) {
  // Stacks Period 1 mean, Period 2 mean, Difference, and a binary Hotspot mask (>= p90Threshold)
  var stack = ee.Image.cat([
    this.meanP1.rename('temp_P1'),
    this.meanP2.rename('temp_P2'),
    this.diffMap.rename('warming'),
    this.diffMap.gte(p90Threshold).selfMask().rename('hotspot_px')
  ]);


  // Combines mean temperature reduction with a pixel count of hotspot cells per province
  var combinedReducer = ee.Reducer.mean().forEachBand(stack.select(['temp_P1', 'temp_P2', 'warming']))
    .combine({ reducer2: ee.Reducer.count().forEachBand(stack.select(['hotspot_px'])), sharedInputs: false });


  // Applies the reducer across every province polygon in the country
  var statsFC = stack.reduceRegions({
    collection: this.provinces, reducer: combinedReducer, scale: this.scale
  }).filter(ee.Filter.notNull(['temp_P1', 'temp_P2', 'warming']));


  // Returns top-3 warmest/coldest/fastest-warming lists plus provinces containing >=1 hotspot pixel
  return ee.Dictionary({
    warmestP1:      statsFC.sort('temp_P1', false).limit(3).toList(3),
    coldestP1:      statsFC.sort('temp_P1', true).limit(3).toList(3),
    warmestP2:      statsFC.sort('temp_P2', false).limit(3).toList(3),
    coldestP2:      statsFC.sort('temp_P2', true).limit(3).toList(3),
    fastestWarming: statsFC.sort('warming', false).limit(3).toList(3),
    slowestWarming: statsFC.sort('warming', true).limit(3).toList(3),
    hotspotNames:   statsFC.filter(ee.Filter.gt('hotspot_px', 0)).sort('hotspot_px', false).aggregate_array('ADM1_NAME').distinct()
  });
};


// Computes Jan–Dec monthly mean temperatures for Period 1, Period 2, and their difference
ClimateExplorer.prototype.getMonthlyTable = function() {
  var self   = this;
  // Creates a list of month numbers 1 through 12
  var months = ee.List.sequence(1, 12);
  // Creates short month labels for charts and CSV tables
  var names  = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  // Loops over each month (1–12) and computes national averages for both periods
  return ee.FeatureCollection(months.map(function(m) {
    var mNum = ee.Number(m);
    // Calculates 1981–1999 national average temperature for calendar month mNum
    var v1 = self.p1Col.filter(ee.Filter.calendarRange(mNum, mNum, 'month')).mean()
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true }).get('temp_C');
    // Calculates 2000–2020 national average temperature for calendar month mNum
    var v2 = self.p2Col.filter(ee.Filter.calendarRange(mNum, mNum, 'month')).mean()
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true }).get('temp_C');
    // Stores the month's baseline mean, comparison mean, and difference in a Feature row
    return ee.Feature(null, {
      month: mNum,
      month_name: ee.List(names).get(mNum.subtract(1)),
      '1981–1999 (°C)': v1,
      '2000–2020 (°C)': v2,
      'Warming (°C)': ee.Number(v2).subtract(ee.Number(v1))
    });
  }));
};


// Computes 40-year annual/seasonal time series and pixel-level decadal warming rates
ClimateExplorer.prototype.getTrendData = function() {
  var self  = this;
  // Creates a list of all 40 years from 1981 to 2020
  var years = ee.List.sequence(1981, 2020);


  // Builds a 40-image collection where each image is one year's mean temperature map
  var annualCol = ee.ImageCollection.fromImages(years.map(function(y) {
    var yNum = ee.Number(y);
    return self.fullCol.filter(ee.Filter.calendarRange(yNum, yNum, 'year')).mean()
      .set('year', yNum)
      .set('system:time_start', ee.Date.fromYMD(yNum, 1, 1).millis());
  }));


  // Builds a 40-row table containing annual and seasonal national temperatures for each year
  var seriesTable = ee.FeatureCollection(years.map(function(y) {
    var yNum = ee.Number(y);
    // Annual mean temperature (Jan–Dec)
    var annVal = self.fullCol.filter(ee.Filter.calendarRange(yNum, yNum, 'year')).mean()
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true }).get('temp_C');


    // Boreal Winter (DJF: Dec of year y-1 through Feb of year y)
    var djfStart = ee.Date.fromYMD(yNum.subtract(1), 12, 1);
    var djfEnd   = ee.Date.fromYMD(yNum, 3, 1);
    var djfVal   = self.tempCol.filterDate(djfStart, djfEnd).mean()
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true }).get('temp_C');


    // Spring (MAM: March–May)
    var mamVal = self.fullCol.filter(ee.Filter.calendarRange(yNum, yNum, 'year'))
      .filter(ee.Filter.calendarRange(3, 5, 'month')).mean()
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true }).get('temp_C');


    // Summer (JJA: June–August)
    var jjaVal = self.fullCol.filter(ee.Filter.calendarRange(yNum, yNum, 'year'))
      .filter(ee.Filter.calendarRange(6, 8, 'month')).mean()
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true }).get('temp_C');


    // Autumn (SON: September–November)
    var sonVal = self.fullCol.filter(ee.Filter.calendarRange(yNum, yNum, 'year'))
      .filter(ee.Filter.calendarRange(9, 11, 'month')).mean()
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true }).get('temp_C');


    // Returns one row per year with Annual, DJF, MAM, JJA, and SON values
    return ee.Feature(null, { year: yNum, temp_C: annVal, DJF: djfVal, MAM: mamVal, JJA: jjaVal, SON: sonVal });
  }));


  // Builds a 480-row table (40 years × 12 months) of national monthly temperatures
  var monthlySeries = self.fullCol.map(function(img) {
    var d = ee.Date(img.get('system:time_start'));
    var mVal = img.reduceRegion({
      reducer: ee.Reducer.mean(), geometry: self.roiGeom, scale: self.scale, maxPixels: 1e9, bestEffort: true
    }).get('temp_C');
    return ee.Feature(null, { year: d.get('year'), month: d.get('month'), temp_C: mVal });
  });


  // Adds a constant "year" band to each annual image so linearFit() can compute pixel slopes
  var trendStack = annualCol.map(function(img) {
    return ee.Image.constant(img.get('year')).toFloat().rename('year').addBands(img.toFloat());
  });
  // Fits an Ordinary Least Squares slope per pixel and multiplies by 10 to get °C per decade
  var decadalTrend = trendStack.reduce(ee.Reducer.linearFit()).select('scale').multiply(10).clip(this.roiGeom).rename('trend_dec');


  // Returns the image collection, annual/seasonal table, monthly table, and trend map
  return { annualCol: annualCol, seriesTable: seriesTable, monthlySeries: monthlySeries, decadalTrend: decadalTrend };
};


// Helper function: formats a number with an explicit "+" or "−" sign
function fmtSigned(v, dec) {
  // Converts the input into a JavaScript floating-point number
  var n = Number(v);
  // Returns a safe zero string if the value is missing or invalid
  if (isNaN(n)) return '0.00';
  // Rounds the number to the requested decimal places (default: 2)
  var s = n.toFixed(dec !== undefined ? dec : 2);
  // Prepends a "+" sign for positive values so warming vs. cooling is immediately clear
  return n > 0 ? '+' + s : s;
}


// Computes Ordinary Least Squares (OLS) linear regression slope, R², t-stat, and two-tailed p-value
function computeOLSStats(rows, propName) {
  // Prepares an empty array to store valid (year, temperature) coordinate pairs
  var pts = [];
  // Loops over every row in the 40-year table and extracts numeric x (year) and y (temperature)
  rows.forEach(function(r) {
    var x = Number(r.properties.year);
    var y = Number(r.properties[propName]);
    if (!isNaN(x) && !isNaN(y)) pts.push({ x: x, y: y });
  });
  // Counts how many valid annual observations are present
  var n = pts.length;
  // Returns safe defaults if fewer than 4 valid years exist
  if (n < 4) return { n: n, df: 0, slopeDec: 0, seDec: 0, r2: 0, tStat: 0, pVal: 1, sigLabel: 'insufficient data' };


  // Computes the mean of years (meanX) and mean of temperatures (meanY)
  var sumX = 0, sumY = 0;
  pts.forEach(function(p) { sumX += p.x; sumY += p.y; });
  var meanX = sumX / n, meanY = sumY / n;


  // Computes sums of squares (Sxx, Syy) and cross-products (Sxy)
  var sxx = 0, syy = 0, sxy = 0;
  pts.forEach(function(p) {
    var dx = p.x - meanX, dy = p.y - meanY;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  });


  // Computes annual slope (b), intercept (a), and sum of squared residuals (SSE)
  var b = sxy / sxx;
  var a = meanY - b * meanX;
  var sse = 0;
  pts.forEach(function(p) {
    var err = p.y - (a + b * p.x);
    sse += err * err;
  });


  // Computes degrees of freedom (df = N - 2 for simple OLS with intercept)
  var df = n - 2;
  // Computes residual variance (s²), standard error of slope (seB), t-statistic, and R²
  var s2 = sse / df;
  var seB = Math.sqrt(s2 / sxx);
  var tStat = seB > 0 ? Math.abs(b / seB) : 0;
  var r2 = syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;


  // Evaluates the two-tailed Student's t-distribution p-value via the regularized incomplete beta function
  var x = df / (df + tStat * tStat);
  var pVal = regularizedBeta(df / 2, 0.5, x);


  // Formats a scientifically accurate description of the p-value under the OLS null hypothesis
  var sigLabel = pVal < 0.001 ? 'p < 0.001 (statistically significant at α = 0.05 under OLS model assumptions)'
               : pVal < 0.01  ? 'p = ' + pVal.toFixed(3) + ' (statistically significant at α = 0.05 under OLS model assumptions)'
               : pVal < 0.05  ? 'p = ' + pVal.toFixed(3) + ' (statistically significant at α = 0.05 under OLS model assumptions)'
               : 'p = ' + pVal.toFixed(2) + ' (not statistically significant at α = 0.05; consistent with no linear trend under the null model)';


  // Returns all regression metrics in a single object
  return { n: n, df: df, slopeDec: b * 10, seDec: seB * 10, r2: r2, tStat: tStat, pVal: pVal, sigLabel: sigLabel };
}


// Helper math function: computes the regularized incomplete beta function I_x(a, b) for Student's t p-values
function regularizedBeta(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  var lbeta = lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  var front = Math.exp(lbeta);
  var f = 1, c = 1, d = 0;
  for (var i = 0; i <= 200; i++) {
    var m = Math.floor(i / 2);
    var num;
    if (i === 0) num = 1;
    else if (i % 2 === 0) num = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    else num = -((a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + num * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    d = 1 / d;
    c = 1 + num / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    f *= c * d;
    if (Math.abs(c * d - 1) < 1e-10) break;
  }
  return x < (a + 1) / (a + b + 2) ? (front * f) / a : 1 - (front * f) / b;
}


// Helper math function: Lanczos approximation of log-Gamma ln(Γ(z))
function lnGamma(z) {
  var c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
  var x = z, y = z, tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  var ser = 1.000000000190015;
  for (var j = 0; j < 6; j++) ser += c[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}


// ============================================================================
//  STEP 2 – USER INTERFACE LAYOUT & PROGRESSIVE NAVIGATION CONTROLS
// ============================================================================


// Creates the interactive map canvas shown on the left half of the screen
var mapWidget = ui.Map();
// Enables the Layers switcher, Zoom buttons, and Map/Satellite toggle on the map
mapWidget.setControlVisibility({ layerList: true, zoomControl: true, mapTypeControl: true });


// Creates the floating color-bar legend box in the bottom-left corner of the map
var legendPanel = ui.Panel({
  style: { position: 'bottom-left', padding: '6px 10px', backgroundColor: 'rgba(255,255,255,0.95)', shown: false }
});
// Attaches the legend box onto the map widget
mapWidget.add(legendPanel);


// Updates the map color legend whenever a new raster layer is displayed
function updateLegend(title, minLbl, midLbl, maxLbl, palette) {
  // Makes the legend panel visible on the bottom-left corner of the map
  legendPanel.style().set('shown', true);
  // Clears any old legend title, color bar, or labels
  legendPanel.clear();
  // Adds the new bold legend title at the top of the legend box
  legendPanel.add(ui.Label({ value: title, style: { fontWeight: 'bold', fontSize: '11.5px', margin: '0 0 3px 0' } }));
  // Renders a horizontal gradient color bar using the active palette hex codes
  legendPanel.add(ui.Thumbnail({
    image: ee.Image.pixelLonLat().select(0),
    params: { bbox: [0, 0, 1, 0.1], dimensions: '210x12', format: 'png', min: 0, max: 1, palette: palette },
    style: { stretch: 'horizontal', margin: '2px 0' }
  }));
  // Adds the minimum, midpoint, and maximum tick labels directly underneath the color bar
  legendPanel.add(ui.Panel({
    widgets: [
      ui.Label(minLbl, { fontSize: '10.5px', margin: '0' }),
      ui.Label(midLbl, { fontSize: '10.5px', margin: '0 auto' }),
      ui.Label(maxLbl, { fontSize: '10.5px', margin: '0' })
    ],
    layout: ui.Panel.Layout.flow('horizontal'),
    style: { stretch: 'horizontal' }
  }));
}


// Creates the right-hand control & results panel (555 px wide)
var sidePanel = ui.Panel({ style: { width: '555px', padding: '10px 12px', backgroundColor: '#f8f9fa' } });
// Splits the screen horizontally: Map on the left, Controls/Results on the right
ui.root.widgets().reset([ui.SplitPanel({ firstPanel: mapWidget, secondPanel: sidePanel, orientation: 'horizontal' })]);


// Creates the dark-blue title banner at the top of the right-hand panel
var headerBox = ui.Panel({ style: { backgroundColor: '#1b4f72', padding: '7px 10px', margin: '0 0 6px 0' } });
// Adds the main application title inside the banner
headerBox.add(ui.Label({
  value: 'Global Surface Air Temperature Explorer (1981–2020)',
  style: { color: 'white', fontWeight: 'bold', fontSize: '13.5px', margin: '0 0 2px 0', backgroundColor: '#1b4f72' }
}));
// Adds the subtitle showing the exact baseline and comparison date ranges
headerBox.add(ui.Label({
  value: 'Period 1 (Baseline): 1981–1999  |  Period 2 (Comparison): 2000–2020',
  style: { color: '#d6eaf8', fontSize: '11px', margin: '0', backgroundColor: '#1b4f72' }
}));
// Attaches the title banner to the top of the right-hand side panel
sidePanel.add(headerBox);


// Tracks the currently selected country, whether analysis has started, and map centering state
var selectedCountry = DEFAULT_COUNTRY;
var hasStarted = false;
var lastCenteredCountry = null;


// Safely centers the map on a country boundary without throwing transient RPC errors
function safeCenterOnCountry(roiFc) {
  // Evaluates the bounding box asynchronously on the server before moving the map camera
  roiFc.geometry().bounds(1000).evaluate(function(b) {
    if (b) {
      mapWidget.centerObject(ee.Geometry(b));
    }
  });
}


// Creates the "Country:" label next to the dropdown
var countryLabel = ui.Label({
  value: 'Country:',
  style: { fontWeight: 'bold', fontSize: '11px', color: '#1b4f72', margin: '6px 4px 0 0' }
});


// Creates the country dropdown menu with "Turkey" preselected immediately on load
var countryDropdown = ui.Select({
  items: ['Turkey'],
  value: 'Turkey',
  placeholder: 'Turkey',
  style: { width: '135px', margin: '0 5px 0 0' },
  onChange: function(val) {
    // Ignores empty selections
    if (!val) return;
    // Updates the global selectedCountry variable to the newly chosen country
    selectedCountry = val;
    // Resets the camera flag so the map pans to the new country
    lastCenteredCountry = null;
    // Launches the analysis immediately if already running, otherwise previews the outline
    if (hasStarted) {
      launchCountry(val);
    } else {
      previewCountryOutline(val);
    }
  }
});


// Loads all world country names asynchronously while keeping "Turkey" selected at the top
ee.FeatureCollection('USDOS/LSIB_SIMPLE/2017').aggregate_array('country_na').distinct().sort()
  .evaluate(function(list) {
    if (list && list.length > 0) {
      // Places Turkey first so users don't have to scroll down to T
      var filtered = list.filter(function(c) { return c !== 'Turkey'; });
      var ordered = ['Turkey'].concat(filtered);
      countryDropdown.items().reset(ordered);
      ui.util.setTimeout(function() {
        countryDropdown.setValue('Turkey', false);
      }, 100);
    }
  });


// Creates the green Start Analysis button that initiates Task A.1
var startBtn = ui.Button({
  label: '▶ Start Analysis (Task A.1)',
  style: { fontWeight: 'bold', color: '#145a32', margin: '0 5px 0 0', fontSize: '11px' },
  onClick: function() {
    hasStarted = true;
    launchCountry(selectedCountry);
  }
});


// Creates the Scientific Audit Trail button ("How should I trust this result?") visible at startup
var trustBtn = ui.Button({
  label: 'How should I trust this result?',
  style: { color: '#5b2c6f', margin: '0', fontSize: '11px' },
  onClick: function() {
    showTrustScreen();
  }
});


// Places Country selector, Start Analysis, and Scientific Audit button in the top row
sidePanel.add(ui.Panel({
  widgets: [countryLabel, countryDropdown, startBtn, trustBtn],
  layout: ui.Panel.Layout.flow('horizontal'),
  style: { stretch: 'horizontal', margin: '0 0 6px 0' }
}));


// ============================================================================
//  PROGRESSIVE BUTTON BAR (ONE-CLICK SAVE FILES AVAILABLE FROM STEP 1)
// ============================================================================
var navButtons = {};
var activeTabId = null;
var saveContextTab = 'A1'; // Remembers which analysis screen the user was on when clicking Save Files


// Stores workflow state so downstream buttons appear only after prerequisite steps finish
var progressState = {
  started: false,       // True once Start Analysis is clicked (unlocks A1, A2, B, C, D & Save Files)
  trendsDone: false     // True once Task D OLS trends finish (unlocks Questions 1–6 & Dig Deeper)
};


// Defines the 8 workflow buttons and their base text labels
var navDefs = [
  { id: 'A1',   baseLabel: 'Task A.1 (1981–99)' },
  { id: 'A2',   baseLabel: 'Task A.2 (2000–20)' },
  { id: 'B',    baseLabel: 'Task B (Difference)' },
  { id: 'C',    baseLabel: 'Task C (Monthly)' },
  { id: 'D',    baseLabel: 'Task D (Trends)' },
  { id: 'QA',   baseLabel: 'Questions 1–6' },
  { id: 'TAIL', baseLabel: 'Dig Deeper (Tail)' },
  { id: 'SAVE', baseLabel: 'Save Files' }
];


// Shows or hides workflow buttons based on completed milestones
function refreshButtonVisibility() {
  // Keeps the entire workflow bar hidden until Start Analysis is clicked
  navContainer.style().set('shown', progressState.started);
  if (!progressState.started) return;


  // Shows Tasks A.1–D and the one-click Save Files button immediately once started
  navButtons.A1.style().set('shown', true);
  navButtons.A2.style().set('shown', true);
  navButtons.B.style().set('shown', true);
  navButtons.C.style().set('shown', true);
  navButtons.D.style().set('shown', true);
  navButtons.SAVE.style().set('shown', true);


  // Unlocks Questions 1–6 and Dig Deeper once Task D OLS statistics finish
  navButtons.QA.style().set('shown', progressState.trendsDone);
  navButtons.TAIL.style().set('shown', progressState.trendsDone);
}


// Highlights the active screen button with "●" and bold crimson text
function setActiveTab(tabId) {
  activeTabId = tabId;


  // Highlights the Scientific Audit Trail button if active
  if (tabId === 'TRUST') {
    trustBtn.setLabel('● How should I trust this result?');
    trustBtn.style().set('color', '#b2182b');
    trustBtn.style().set('fontWeight', 'bold');
  } else {
    trustBtn.setLabel('How should I trust this result?');
    trustBtn.style().set('color', '#5b2c6f');
    trustBtn.style().set('fontWeight', 'normal');
  }


  // Loops over every workflow button and highlights the active one
  navDefs.forEach(function(def) {
    var btn = navButtons[def.id];
    if (!btn) return;
    if (def.id === tabId) {
      btn.setLabel('● ' + def.baseLabel);
      btn.style().set('color', '#b2182b');
      btn.style().set('fontWeight', 'bold');
    } else {
      btn.setLabel(def.baseLabel);
      btn.style().set('color', def.id === 'SAVE' ? '#7d6608' : '#1b4f72');
      btn.style().set('fontWeight', def.id === 'SAVE' ? 'bold' : 'normal');
    }
  });
}


// Instantiates each button in the navigation bar
navDefs.forEach(function(def) {
  navButtons[def.id] = ui.Button({
    label: def.baseLabel,
    style: {
      width: '120px',
      margin: '2px',
      color: def.id === 'SAVE' ? '#7d6608' : '#1b4f72',
      fontWeight: def.id === 'SAVE' ? 'bold' : 'normal',
      fontSize: '10.8px',
      shown: false
    },
    onClick: function() {
      navigateToTab(def.id);
    }
  });
});


// Arranges the 8 task buttons into two neat 4-button rows
var navRow1 = ui.Panel({
  widgets: [navButtons.A1, navButtons.A2, navButtons.B, navButtons.C],
  layout: ui.Panel.Layout.flow('horizontal'),
  style: { margin: '0' }
});
var navRow2 = ui.Panel({
  widgets: [navButtons.D, navButtons.QA, navButtons.TAIL, navButtons.SAVE],
  layout: ui.Panel.Layout.flow('horizontal'),
  style: { margin: '0' }
});


// Creates the status instruction line above the two button rows
var navStatusHint = ui.Label({
  value: 'Workflow Steps (● = Active | Click "Save Files" anytime to immediately queue visited stages\' files):',
  style: { fontWeight: 'bold', fontSize: '10.8px', color: '#333', margin: '0 0 2px 2px', backgroundColor: '#eaf2f8' }
});


// Wraps the status hint and two button rows inside a soft blue container
var navContainer = ui.Panel({
  widgets: [navStatusHint, navRow1, navRow2],
  style: { backgroundColor: '#eaf2f8', padding: '5px 6px', margin: '0 0 6px 0', shown: false }
});
sidePanel.add(navContainer);


// Creates the white main content panel where maps, charts, and answers appear
var stageBody = ui.Panel({ style: { backgroundColor: 'white', padding: '10px 12px', margin: '0 0 6px 0' } });
sidePanel.add(stageBody);


// Helper UI function: adds a light-blue orientation box ("Where to look" / "What this means")
function addGuidanceBox(whereText, meaningText) {
  var box = ui.Panel({ style: { backgroundColor: '#ebf5fb', padding: '7px 9px', margin: '4px 0 6px 0' } });
  box.add(ui.Label({ value: 'Where to look:', style: { fontWeight: 'bold', fontSize: '11px', color: '#1b4f72', margin: '0 0 1px 0', backgroundColor: '#ebf5fb' } }));
  box.add(ui.Label({ value: whereText, style: { fontSize: '11px', color: '#222', margin: '0 0 4px 0', backgroundColor: '#ebf5fb' } }));
  box.add(ui.Label({ value: 'What this means:', style: { fontWeight: 'bold', fontSize: '11px', color: '#922b21', margin: '0 0 1px 0', backgroundColor: '#ebf5fb' } }));
  box.add(ui.Label({ value: meaningText, style: { fontSize: '11px', color: '#222', margin: '0', backgroundColor: '#ebf5fb' } }));
  stageBody.add(box);
}


// Helper UI function: adds a structured card with separate labelled sub-items
function addSequencedCard(container, heading, partsList) {
  var card = ui.Panel({ style: { backgroundColor: '#f8f9fa', padding: '8px 10px', margin: '0 0 7px 0' } });
  card.add(ui.Label({
    value: heading,
    style: { fontWeight: 'bold', fontSize: '11.5px', color: '#1b4f72', margin: '0 0 4px 0', backgroundColor: '#f8f9fa' }
  }));
  partsList.forEach(function(p) {
    card.add(ui.Label({
      value: p.label,
      style: { fontWeight: 'bold', fontSize: '11px', color: p.color || '#145a32', margin: '2px 0 1px 0', backgroundColor: '#f8f9fa' }
    }));
    card.add(ui.Label({
      value: p.text,
      style: { fontSize: '11px', color: '#222', margin: '0 0 3px 0', backgroundColor: '#f8f9fa' }
    }));
  });
  container.add(card);
}


// Helper UI function: creates a collapsible "How was this calculated?" methodology box
function addMethodExpander(container, titleText, rowsList) {
  var isOpen = false;
  var detailsBox = ui.Panel({ style: { backgroundColor: '#f4ecf7', padding: '6px 8px', margin: '2px 0 6px 0', shown: false } });
  rowsList.forEach(function(r) {
    detailsBox.add(ui.Label({
      value: r.item + ': ' + r.desc,
      style: { fontSize: '10.5px', color: '#222', margin: '0 0 2px 0', backgroundColor: '#f4ecf7' }
    }));
  });


  var toggleBtn = ui.Button({
    label: '▸ How was this calculated? (' + titleText + ')',
    style: { fontSize: '10.5px', color: '#5b2c6f', margin: '0 0 4px 0' },
    onClick: function() {
      isOpen = !isOpen;
      detailsBox.style().set('shown', isOpen);
      toggleBtn.setLabel((isOpen ? '▾ Hide calculation method (' : '▸ How was this calculated? (') + titleText + ')');
    }
  });


  container.add(toggleBtn);
  container.add(detailsBox);
}


// Builds the structured Scientific Audit Trail dictionary (shared by UI & Drive Export)
function getAuditTrailContent(disp) {
  return {
    Dataset_And_Provider: 'ECMWF ERA5-Land Monthly Aggregated (GEE asset: ECMWF/ERA5_LAND/MONTHLY_AGGR), produced by the European Centre for Medium-Range Weather Forecasts (Copernicus Climate Change Service). Variable: temperature_2m (2-meter air temperature, native unit: Kelvin).',
    ERA5_To_ERA5Land_Provenance: 'ERA5-Land is a land-surface model replay driven by atmospheric forcing from the global ERA5 reanalysis (which assimilates surface station, radiosonde, and satellite observations). ERA5-Land does not independently assimilate all observations directly; instead, it downscales ERA5 atmospheric fields onto a ~0.1° (~11.1 km nominal spacing at the equator) monthly grid, providing spatially continuous land estimates subject to valid-data masks and coastal boundaries.',
    Period_Boundaries_And_Conversion: 'Baseline Period (Task A.1): Jan 1981 – Dec 1999 (19 complete years = 228 monthly grids). Comparison Period (Task A.2): Jan 2000 – Dec 2020 (21 complete years = 252 monthly grids). Unit conversion: T(°C) = T(K) − 273.15; pixel warming ΔT = T_comparison − T_baseline.',
    Trend_Hotspot_Anomaly_Definitions: 'Linear Trend (Task D): Ordinary Least Squares (OLS) linear regression on 40 annual or seasonal means (1981–2020), scaled by 10 to report °C per decade. Spatial Hotspots (Dig Deeper): Pixels at or above the ' + TAIL_PERCENTILE + 'th percentile of valid pixel-level warming differences (ΔT) within ' + disp + '. Configurable Anomaly Indicator: ±' + SIGMA_THRESHOLD.toFixed(1) + ' standard deviations (σ) relative to ' + disp + '\'s 19-year baseline (1981–1999)—an exploratory statistical rule rather than a universal physical threshold.',
    Statistical_Confidence_And_pValues: 'Under the statistical model\'s null hypothesis (zero true linear slope, independent normally distributed residuals), p < 0.05 means there is less than a 5% probability of observing a slope at least as extreme as the measured one. A significant OLS slope indicates evidence of a trend under model assumptions—it does not, by itself, prove anthropogenic attribution. For simple OLS with an intercept on N = 40 complete annual observations, degrees of freedom equal df = 38; however, year-to-year serial correlation (autocorrelation) in climate series can narrow standard errors and make nominal p-values optimistic.',
    Spatial_Scale_And_Baseline_Limitations: 'Nominal Resolution (~11.1 km): Resampling at a finer processing scale does not create finer physical climate detail; narrow mountain valleys and coastal microclimates are smoothed across ~11.1 km grid cells. 19-Year Baseline Sample Size: Because 1981–1999 contains 19 annual observations, its estimated standard deviation (σ) carries sampling uncertainty.',
    Reproducibility_And_Consistency_Checks: '1. Map Inspector: Click any location on the map using GEE\'s Inspector tab to read the selected image layer\'s value at the inspected pixel and processing scale (gridded reanalysis estimates, not raw station readings). 2. Pixel Arithmetic Consistency: When evaluated on the exact same pixel, dataset, mask, and scale, T_baseline (Task A.1) + ΔT (Task B) = T_comparison (Task A.2). 3. Independent Recomputation: All rasters (GeoTIFF), time-series tables (CSV), Q1–Q6 answers (CSV), and boundary vectors (GeoJSON) exported via Save Files allow full independent verification in Excel, R, or Python.'
  };
}


// ============================================================================
//  SCIENTIFIC AUDIT TRAIL ("HOW SHOULD I TRUST THIS RESULT?")
// ============================================================================
function showTrustScreen() {
  setActiveTab('TRUST');
  var disp = (selectedCountry === 'Turkey') ? 'Türkiye (Turkey)' : selectedCountry;
  var audit = getAuditTrailContent(disp);


  stageBody.clear();
  stageBody.add(ui.Label({
    value: 'Scientific Audit Trail — How to Interpret & Verify These Results',
    style: { fontWeight: 'bold', fontSize: '12.5px', color: '#5b2c6f', margin: '0 0 4px 0' }
  }));


  addGuidanceBox(
    'The four sections below document data provenance, mathematical formulas, statistical assumptions, and verification steps (also exported automatically via Save Files).',
    'This audit trail explains both what these results reliably show and where gridded reanalysis and linear trend models have scientific limitations.'
  );


  // Part 1: Data Provenance
  addSequencedCard(stageBody, '1. Data Provenance (Source, Variables & Resolution)', [
    { label: 'Dataset & Provider:', color: '#1b4f72', text: audit.Dataset_And_Provider },
    { label: 'How ERA5-Land Is Produced (ERA5-to-ERA5-Land Relationship):', color: '#145a32', text: audit.ERA5_To_ERA5Land_Provenance }
  ]);


  // Part 2: Calculation Methodology
  addSequencedCard(stageBody, '2. Calculation Methodology (Periods, Conversions & Estimators)', [
    { label: 'Period Boundaries & Unit Conversion:', color: '#1b4f72', text: audit.Period_Boundaries_And_Conversion },
    { label: 'Trend Estimator, Hotspots & Anomaly Thresholds:', color: '#b2182b', text: audit.Trend_Hotspot_Anomaly_Definitions }
  ]);


  // Part 3: Statistical Confidence & Limitations
  addSequencedCard(stageBody, '3. Statistical Confidence & Scientific Limitations', [
    { label: 'Interpreting p-Values & Degrees of Freedom:', color: '#922b21', text: audit.Statistical_Confidence_And_pValues },
    { label: 'Spatial Scale & Baseline Uncertainty:', color: '#7d6608', text: audit.Spatial_Scale_And_Baseline_Limitations }
  ]);


  // Part 4: Independent Reproducibility
  addSequencedCard(stageBody, '4. Independent Reproducibility & Consistency Checks', [
    { label: 'How to Inspect & Reproduce Results Yourself:', color: '#145a32', text: audit.Reproducibility_And_Consistency_Checks }
  ]);


  var actionRow = ui.Panel({
    widgets: [
      ui.Button({
        label: hasStarted ? '← Return to Active Analysis' : '▶ Start Analysis (Task A.1)',
        style: { fontWeight: 'bold', color: '#145a32', stretch: 'horizontal' },
        onClick: function() {
          if (hasStarted && explorer) {
            navigateToTab(lastAnalysisTab || 'A1');
          } else {
            hasStarted = true;
            launchCountry(selectedCountry);
          }
        }
      })
    ],
    layout: ui.Panel.Layout.flow('horizontal'),
    style: { stretch: 'horizontal', margin: '2px 0 0 0' }
  });
  stageBody.add(actionRow);
}


// ============================================================================
//  STEP 3 – CLEAN WELCOME SCREEN (NO PREMATURE BUTTONS OR ANALYSIS)
// ============================================================================
function previewCountryOutline(countryName) {
  hasStarted = false;
  progressState = { started: false, trendsDone: false };
  refreshButtonVisibility();
  setActiveTab(null);
  startBtn.setLabel('▶ Start Analysis (Task A.1)');


  var disp = (countryName === 'Turkey') ? 'Türkiye (Turkey)' : countryName;
  var roi = ee.FeatureCollection('USDOS/LSIB_SIMPLE/2017').filter(ee.Filter.eq('country_na', countryName));
  mapWidget.layers().reset();
  legendPanel.style().set('shown', false);
  safeCenterOnCountry(roi);
  lastCenteredCountry = countryName;
  mapWidget.layers().add(ui.Map.Layer(roi.style({ color: '#1b4f72', fillColor: '1b4f7222', width: 2 }), {}, disp + ' Study Area Boundary'));


  stageBody.clear();
  stageBody.add(ui.Label({
    value: 'Click "▶ Start Analysis (Task A.1)" to Begin',
    style: { fontWeight: 'bold', fontSize: '13px', color: '#1b4f72', margin: '0 0 4px 0' }
  }));
  stageBody.add(ui.Label({
    value: 'Selected Country: ' + disp + ' (outlined on the left map). Click "▶ Start Analysis (Task A.1)" above to load Task A.1, or click "How should I trust this result?" to inspect data provenance and statistical assumptions first.',
    style: { fontSize: '11.5px', color: '#222', margin: '0 0 6px 0' }
  }));


  var steps = [
    '• Phase 1 (Tasks A.1, A.2, B, C, D + One-Click Save Files): Unlocks immediately when you click Start Analysis—opening Task A.1 (1981–1999 Baseline Mean Temperature).',
    '• Phase 2 (Questions 1–6 & Dig Deeper): Unlocks automatically once Task D trend statistics finish computing so every answer is backed by verified numbers.',
    '• One-Click Visited-Stage Save Files: Click "Save Files" from any screen to immediately queue the GeoTIFF rasters, CSV tables, full Q1–Q6 answers, audit trail, and boundary files for visited stages.'
  ];
  steps.forEach(function(s) {
    stageBody.add(ui.Label({ value: s, style: { fontSize: '11px', color: '#333', margin: '0 0 3px 0' } }));
  });
}


// ============================================================================
//  STEP 4 – DEDICATED VIEWS FOR EVERY STAGE
// ============================================================================
var explorer = null;
var cachedStats = null;
var cachedMonthly = null;
var cachedTrend = null;
var cachedSeriesRows = null;
var cachedMonthlyRows = null;
var cachedTrendSummary = null;
var cachedProvRankings = null;
var activeDiffRange = 1.5;
var deeperFeatureToExport = null;
var storedQAFull = null;
var lastAnalysisTab = 'A1';


// Tracks strictly which analysis tabs the user has actually visited so Save Files exports only those
var stageMilestones = {
  A1: false,
  A2: false,
  B: false,
  C: false,
  D: false,
  QA: false,
  TAIL: false
};


// Routes button clicks to the matching screen and records that specific stage as visited
function navigateToTab(tabId) {
  if (tabId !== 'TRUST' && tabId !== 'SAVE') {
    lastAnalysisTab = tabId;
    saveContextTab = tabId;
    if (stageMilestones.hasOwnProperty(tabId)) {
      stageMilestones[tabId] = true;
    }
  }
  setActiveTab(tabId);
  if (tabId === 'A1')         { showSpatialView('A1'); }
  else if (tabId === 'A2')    { showSpatialView('A2'); }
  else if (tabId === 'B')     { showSpatialView('B'); }
  else if (tabId === 'C')     { showTaskC(); }
  else if (tabId === 'D')     { showTaskD(); }
  else if (tabId === 'QA')    { showQuestions(); }
  else if (tabId === 'TAIL')  { showTailExtremes(); }
  else if (tabId === 'SAVE')  { showSaveScreen(saveContextTab); }
  else if (tabId === 'TRUST') { showTrustScreen(); }
}


// Shared spatial map controller for Task A.1, Task A.2, and Task B
function showSpatialView(mode) {
  stageBody.clear();
  mapWidget.layers().reset();
  if (lastCenteredCountry !== explorer.countryName) {
    safeCenterOnCountry(explorer.roi);
    lastCenteredCountry = explorer.countryName;
  }


  activeDiffRange = 1.5;
  var meanMin = -2, meanMax = 20;


  var l1 = ui.Map.Layer(explorer.meanP1,  { min: meanMin, max: meanMax, palette: explorer.tempPalette }, 'Task A.1: 1981–1999 Mean Temp (°C)', mode === 'A1');
  var l2 = ui.Map.Layer(explorer.meanP2,  { min: meanMin, max: meanMax, palette: explorer.tempPalette }, 'Task A.2: 2000–2020 Mean Temp (°C)', mode === 'A2');
  var l3 = ui.Map.Layer(explorer.diffMap, { min: -activeDiffRange, max: activeDiffRange, palette: explorer.diffPalette }, 'Task B: Temp Difference (P2 − P1) (°C)', mode === 'B');
  mapWidget.layers().add(l1); mapWidget.layers().add(l2); mapWidget.layers().add(l3);


  if (mode === 'A1') {
    updateLegend('Task A.1: Mean Temp (1981–1999)', meanMin + ' °C', '9 °C', meanMax + ' °C', explorer.tempPalette);
    stageBody.add(ui.Label({
      value: 'Task A · Part A.1: Baseline Mean Temperature (1981–1999) — ' + explorer.displayName,
      style: { fontWeight: 'bold', fontSize: '12.5px', color: '#b2182b' }
    }));
    addGuidanceBox(
      'The map on the left and the color bar in the bottom-left corner (Blue = cooler high-elevation zones, Yellow = mild plateaus, Red = warmer coasts/lowlands).',
      'This map shows the 19-year baseline average air temperature (1981–1999). Click "Task A.2 (2000–20)" next, or click "Save Files" anytime to export visited stages.'
    );
  } else if (mode === 'A2') {
    updateLegend('Task A.2: Mean Temp (2000–2020)', meanMin + ' °C', '9 °C', meanMax + ' °C', explorer.tempPalette);
    stageBody.add(ui.Label({
      value: 'Task A · Part A.2: Comparison Mean Temperature (2000–2020) — ' + explorer.displayName,
      style: { fontWeight: 'bold', fontSize: '12.5px', color: '#b2182b' }
    }));
    addGuidanceBox(
      'The map on the left (using the exact same color scale as Task A.1 so you can compare them directly).',
      'Warm orange and red zones expand further inland and northward compared to 1981–1999. Click "Task B (Difference)" next, or click "Save Files" to export visited stages.'
    );
  } else {
    updateLegend('Task B: Temp Difference (White = 0.0 °C)', '-1.5 °C', '0.0 °C', '+1.5 °C', explorer.diffPalette);
    stageBody.add(ui.Label({
      value: 'Task B: Temperature Difference Map (2000–2020 minus 1981–1999) — ' + explorer.displayName,
      style: { fontWeight: 'bold', fontSize: '12.5px', color: '#b2182b' }
    }));
    addGuidanceBox(
      'The difference map on the left and the legend in the bottom-left corner.',
      'White = 0.0 °C (no change), red shades = Warming Pattern (temperature rose), and blue shades = Cooling Pattern (temperature dropped).'
    );
  }


  var statsBox = ui.Panel({ style: { margin: '2px 0' } });
  statsBox.add(ui.Label({ value: 'Calculating ' + explorer.displayName + ' statistics...', style: { fontSize: '11.5px', color: '#1b4f72' } }));
  stageBody.add(statsBox);


  if (!cachedStats) cachedStats = explorer.getSpatialStats();
  cachedStats.evaluate(function(d) {
    if (!d || d.p1Mean === null) {
      statsBox.clear();
      statsBox.add(ui.Label('No valid land temperature pixels found for ' + explorer.displayName + '.'));
      return;
    }


    var obsMin = Math.min(Number(d.p1P02), Number(d.p2P02));
    var obsMax = Math.max(Number(d.p1P98), Number(d.p2P98));
    if (!isNaN(obsMin) && obsMin < -2) meanMin = Math.floor(obsMin);
    if (!isNaN(obsMax) && obsMax > 20) meanMax = Math.ceil(obsMax);


    var obsDiffExtreme = Math.max(Math.abs(Number(d.dMin || 0)), Math.abs(Number(d.dP98 || 0)));
    if (!isNaN(obsDiffExtreme) && obsDiffExtreme > 1.5) {
      activeDiffRange = Number(Math.ceil(obsDiffExtreme * 2) / 2);
    }


    l1.setVisParams({ min: meanMin, max: meanMax, palette: explorer.tempPalette });
    l2.setVisParams({ min: meanMin, max: meanMax, palette: explorer.tempPalette });
    l3.setVisParams({ min: -activeDiffRange, max: activeDiffRange, palette: explorer.diffPalette });


    if (mode === 'A1') {
      updateLegend('Task A.1: Mean Temp (1981–1999)', meanMin + ' °C', Math.round((meanMin + meanMax) / 2) + ' °C', meanMax + ' °C', explorer.tempPalette);
    } else if (mode === 'A2') {
      updateLegend('Task A.2: Mean Temp (2000–2020)', meanMin + ' °C', Math.round((meanMin + meanMax) / 2) + ' °C', meanMax + ' °C', explorer.tempPalette);
    } else {
      updateLegend('Task B: Temp Difference (White = 0.0 °C)', '-' + activeDiffRange + ' °C', '0.0 °C', '+' + activeDiffRange + ' °C', explorer.diffPalette);
    }


    statsBox.clear();
    var f = function(v) { return Number(v).toFixed(2); };
    var coolPctNum = Number(d.coolPct || 0);
    var warmPctNum = Number(d.warmPct || 0);


    if (mode === 'A1') {
      addSequencedCard(statsBox, 'Task A.1 Results · Baseline Period (1981–1999)', [
        {
          label: 'National Average Temperature (1981–1999):',
          color: '#1b4f72',
          text: f(d.p1Mean) + ' °C across valid land grid cells of ' + explorer.displayName + '.'
        },
        {
          label: 'Coldest vs. Warmest Grid Cells (1981–1999):',
          color: '#145a32',
          text: 'Coldest pixel: ' + f(d.p1Min) + ' °C  |  Warmest pixel: ' + f(d.p1Max) + ' °C (middle 96% of grid cells lie between ' + f(d.p1P02) + ' °C and ' + f(d.p1P98) + ' °C).'
        }
      ]);
    } else if (mode === 'A2') {
      addSequencedCard(statsBox, 'Task A.2 Results · Comparison Period (2000–2020)', [
        {
          label: 'National Average Temperature (2000–2020):',
          color: '#b2182b',
          text: f(d.p2Mean) + ' °C (a shift of ' + fmtSigned(d.dMean) + ' °C compared to ' + f(d.p1Mean) + ' °C in 1981–1999).'
        },
        {
          label: 'Coldest vs. Warmest Grid Cells (2000–2020):',
          color: '#145a32',
          text: 'Coldest pixel: ' + f(d.p2Min) + ' °C  |  Warmest pixel: ' + f(d.p2Max) + ' °C (middle 96% of grid cells lie between ' + f(d.p2P02) + ' °C and ' + f(d.p2P98) + ' °C).'
        }
      ]);
    } else {
      addSequencedCard(statsBox, 'Task B Results · Temperature Difference (Period 2 minus Period 1)', [
        {
          label: 'Overall National Shift:',
          color: '#1b4f72',
          text: 'Mean difference across ' + explorer.displayName + ' is ' + fmtSigned(d.dMean) + ' °C (pixel range: ' + fmtSigned(d.dMin) + ' °C to ' + fmtSigned(d.dMax) + ' °C).'
        },
        {
          label: 'Warming Pattern:',
          color: '#b2182b',
          text: warmPctNum.toFixed(1) + '% of valid land pixels warmed (mean increase of ' + fmtSigned(d.warmMean) + ' °C across warmed cells, peaking at ' + fmtSigned(d.dMax) + ' °C).'
        },
        {
          label: 'Cooling Pattern:',
          color: '#2166ac',
          text: coolPctNum > 0
            ? coolPctNum.toFixed(1) + '% of valid land pixels cooled (mean change of ' + fmtSigned(d.coolMean) + ' °C, lowest pixel at ' + fmtSigned(d.dMin) + ' °C).'
            : '0.0% of valid land pixels cooled between 1981–1999 and 2000–2020.'
        }
      ]);
    }
  });
}


// Task C View
function showTaskC() {
  stageBody.clear();
  stageBody.add(ui.Label({
    value: 'Task C · Monthly Temperature Time Series & Seasonal Variations (' + explorer.displayName + ')',
    style: { fontWeight: 'bold', fontSize: '12.5px', color: '#b2182b' }
  }));


  addGuidanceBox(
    'The two fine-grid monthly charts below (Part C.1 compares both periods month-by-month; Part C.2 shows the warming difference per month).',
    'Every month in the red 2000–2020 curve sits above the blue 1981–1999 curve; click "Save Files" anytime to export the monthly CSV table alongside your visited maps.'
  );


  if (!cachedMonthly) cachedMonthly = explorer.getMonthlyTable();


  stageBody.add(ui.Chart.feature.byFeature({
    features: cachedMonthly, xProperty: 'month_name', yProperties: ['1981–1999 (°C)', '2000–2020 (°C)']
  }).setChartType('LineChart').setOptions({
    title: 'Part C.1: Monthly Mean Temperature (1981–1999 vs. 2000–2020)',
    hAxis: { title: 'Month', slantedText: false, textStyle: { fontSize: 10.5 } },
    vAxis: {
      title: 'Temperature (°C)',
      gridlines: { interval: [1, 2, 5] },
      minorGridlines: { count: 4 },
      textStyle: { fontSize: 10.5 }
    },
    chartArea: { left: 52, right: 16, top: 36, bottom: 36 },
    legend: { position: 'top', textStyle: { fontSize: 11 } },
    lineWidth: 2.5, pointSize: 5, series: { 0: { color: '#1f77b4' }, 1: { color: '#d62728' } }, height: 205
  }));


  stageBody.add(ui.Chart.feature.byFeature({
    features: cachedMonthly, xProperty: 'month_name', yProperties: ['Warming (°C)']
  }).setChartType('ColumnChart').setOptions({
    title: 'Part C.2: Monthly Warming Difference (2000–2020 minus 1981–1999)',
    hAxis: { title: 'Month', slantedText: false, textStyle: { fontSize: 10.5 } },
    vAxis: {
      title: 'Difference (Δ °C)',
      minValue: 0,
      gridlines: { interval: [0.25, 0.5, 1] },
      minorGridlines: { count: 1 },
      textStyle: { fontSize: 10.5 }
    },
    chartArea: { left: 52, right: 16, top: 34, bottom: 36 },
    legend: { position: 'top', textStyle: { fontSize: 11 } },
    colors: ['#ff7f0e'], height: 195
  }));
}


// Task D View (Unlocks Questions 1–6 & Dig Deeper once trend statistics finish)
function showTaskD() {
  stageBody.clear();
  if (!cachedTrend) cachedTrend = explorer.getTrendData();


  mapWidget.layers().reset();
  mapWidget.layers().add(ui.Map.Layer(cachedTrend.decadalTrend, { min: -0.2, max: 0.8, palette: explorer.trendPalette }, 'Task D: Decadal OLS Slope (°C per decade)', true));
  updateLegend('Task D: 40-Year OLS Slope (°C / decade)', '-0.2 °C/dec', '+0.3 °C/dec', '+0.8 °C/dec', explorer.trendPalette);


  stageBody.add(ui.Label({
    value: 'Task D · Long-Term Trend Analysis & Seasonal Differences (' + explorer.displayName + ')',
    style: { fontWeight: 'bold', fontSize: '12.5px', color: '#b2182b' }
  }));


  addGuidanceBox(
    'The decadal trend map on the left, the fine-grid 40-year chart below, and the Part D.1 / Part D.2 summary cards.',
    'The red line shows the Ordinary Least Squares (OLS) linear trend over 1981–2020. Once calculated below, "Questions 1–6" and "Dig Deeper (Tail)" unlock automatically.'
  );


  stageBody.add(ui.Chart.image.series({
    imageCollection: cachedTrend.annualCol, region: explorer.roiGeom, reducer: ee.Reducer.mean(), scale: explorer.scale, xProperty: 'year'
  }).setOptions({
    title: 'Task D: Annual Mean Temperature & Linear Trend (1981–2020)',
    hAxis: {
      title: 'Year',
      format: '####',
      ticks: [1981, 1985, 1990, 1995, 2000, 2005, 2010, 2015, 2020],
      textStyle: { fontSize: 10.5 }
    },
    vAxis: {
      title: 'Temperature (°C)',
      gridlines: { interval: [1, 2, 5] },
      minorGridlines: { count: 1 },
      textStyle: { fontSize: 10.5 }
    },
    chartArea: { left: 52, right: 16, top: 34, bottom: 36 },
    legend: { position: 'top', textStyle: { fontSize: 11 } },
    trendlines: { 0: { color: 'red', lineWidth: 2.5, showR2: true } }, height: 205
  }));


  var rateBox = ui.Panel({ style: { margin: '3px 0' } });
  rateBox.add(ui.Label({ value: 'Calculating 40-year OLS trends and seasonal rates...', style: { fontSize: '11.5px', color: '#1b4f72' } }));
  stageBody.add(rateBox);


  ee.Dictionary({
    annualRows:  cachedTrend.seriesTable.toList(40),
    monthlyRows: cachedTrend.monthlySeries.toList(480)
  }).evaluate(function(res) {
    if (!res || !res.annualRows) return;
    cachedSeriesRows  = res.annualRows;
    cachedMonthlyRows = res.monthlyRows || [];


    var ann = computeOLSStats(cachedSeriesRows, 'temp_C');
    var djf = computeOLSStats(cachedSeriesRows, 'DJF');
    var mam = computeOLSStats(cachedSeriesRows, 'MAM');
    var jja = computeOLSStats(cachedSeriesRows, 'JJA');
    var son = computeOLSStats(cachedSeriesRows, 'SON');
    cachedTrendSummary = { ann: ann, DJF: djf, MAM: mam, JJA: jja, SON: son };


    progressState.trendsDone = true;
    navStatusHint.setValue('All Workflow Steps Unlocked (● = Active | Click "Save Files" anytime to immediately queue visited stages\' files):');
    refreshButtonVisibility();


    rateBox.clear();
    var pFmt = function(p) { return p < 0.001 ? 'p < 0.001' : 'p = ' + p.toFixed(3); };


    addSequencedCard(rateBox, 'Task D · OLS Trend Analysis Results (' + explorer.displayName + ', N = ' + ann.n + ' years, df = ' + ann.df + ')', [
      {
        label: 'Part D.1 — Long-Term Annual Trend (1981–2020):',
        color: '#b2182b',
        text: 'Linear slope: ' + fmtSigned(ann.slopeDec, 3) + ' °C/decade (±' + (1.96 * ann.seDec).toFixed(3) + ' °C/dec 95% OLS CI; cumulative 40-year change: ' + fmtSigned(ann.slopeDec * 4) + ' °C). R² = ' + ann.r2.toFixed(2) + ', ' + ann.sigLabel + '.'
      },
      {
        label: 'Part D.2 — Seasonal Linear Trends (°C per Decade):',
        color: '#1b4f72',
        text: '• Winter (DJF, Dec–Feb): ' + fmtSigned(djf.slopeDec, 3) + ' °C/decade (' + pFmt(djf.pVal) + ')\n' +
              '• Spring (MAM, Mar–May): ' + fmtSigned(mam.slopeDec, 3) + ' °C/decade (' + pFmt(mam.pVal) + ')\n' +
              '• Summer (JJA, Jun–Aug): ' + fmtSigned(jja.slopeDec, 3) + ' °C/decade (' + pFmt(jja.pVal) + ')\n' +
              '• Autumn (SON, Sep–Nov): ' + fmtSigned(son.slopeDec, 3) + ' °C/decade (' + pFmt(son.pVal) + ')'
      }
    ]);
  });
}


// Questions 1–6 View
function showQuestions() {
  stageBody.clear();
  stageBody.add(ui.Label({
    value: 'Discussion Questions (1–6) & Labelled Answers (' + explorer.displayName + ')',
    style: { fontWeight: 'bold', fontSize: '12.5px', color: '#b2182b', margin: '0 0 5px 0' }
  }));


  var qaBox = ui.Panel({ style: { margin: '2px 0' } });
  qaBox.add(ui.Label({ value: 'Preparing exact answers for Questions 1 to 6...', style: { fontSize: '11.5px', color: '#222' } }));
  stageBody.add(qaBox);


  if (!cachedStats) cachedStats = explorer.getSpatialStats();
  if (!cachedTrend) cachedTrend = explorer.getTrendData();


  ee.Dictionary({
    stats: cachedStats,
    annualRows: cachedTrend.seriesTable.toList(40),
    monthlyRows: cachedTrend.monthlySeries.toList(480)
  }).evaluate(function(bundle) {
    if (!bundle || !bundle.stats || bundle.stats.p1Mean === null) return;
    var d = bundle.stats;
    if (!cachedSeriesRows && bundle.annualRows) {
      cachedSeriesRows  = bundle.annualRows;
      cachedMonthlyRows = bundle.monthlyRows || [];
      cachedTrendSummary = {
        ann: computeOLSStats(cachedSeriesRows, 'temp_C'),
        DJF: computeOLSStats(cachedSeriesRows, 'DJF'),
        MAM: computeOLSStats(cachedSeriesRows, 'MAM'),
        JJA: computeOLSStats(cachedSeriesRows, 'JJA'),
        SON: computeOLSStats(cachedSeriesRows, 'SON')
      };
    }


    var p90Thr = Number(d.dP90);
    explorer.getProvinceRankings(p90Thr).evaluate(function(pr) {
      qaBox.clear();
      cachedProvRankings = pr || { hotspotNames: [] };
      var f = function(v) { return Number(v).toFixed(2); };
      var cleanName = function(n) {
        var map = { 'North-West Frontier': 'Khyber Pakhtunkhwa', 'Federally Administered Tribal Areas': 'FATA (Merged into KP)' };
        return map[n] || n;
      };
      var fmtProv = function(list, field, signed) {
        if (!list || list.length === 0) return 'No sub-national units in boundary';
        return list.map(function(feat) {
          var val = feat.properties[field];
          return cleanName(feat.properties.ADM1_NAME) + ' (' + (signed ? fmtSigned(val) : f(val)) + ' °C)';
        }).join(', ');
      };


      var tr = cachedTrendSummary;
      var seasonArr = [
        { name: 'Winter (DJF)', slope: tr.DJF.slopeDec, p: tr.DJF.pVal },
        { name: 'Spring (MAM)', slope: tr.MAM.slopeDec, p: tr.MAM.pVal },
        { name: 'Summer (JJA)', slope: tr.JJA.slopeDec, p: tr.JJA.pVal },
        { name: 'Autumn (SON)', slope: tr.SON.slopeDec, p: tr.SON.pVal }
      ].sort(function(a, b) { return b.slope - a.slope; });


      var hasElev = d.elevSlopeCPerKm !== null && d.elevSlopeCPerKm !== undefined && !isNaN(Number(d.elevSlopeCPerKm));
      var measuredElevSlope = hasElev ? Number(d.elevSlopeCPerKm) : 0;


      // Build complete verbatim text for every sub-question so UI & CSV match 100%
      var q1a = 'Low-elevation southern and coastal provinces have the highest mean temperatures. In Period 2 (2000–2020), the warmest provinces are ' + fmtProv(cachedProvRankings.warmestP2, 'temp_P2', false) + ' (warmest pixel: ' + f(d.p2Max) + ' °C).';
      var q1b = 'High-altitude eastern and mountainous provinces have the lowest mean temperatures. In Period 2 (2000–2020), the coldest provinces are ' + fmtProv(cachedProvRankings.coldestP2, 'temp_P2', false) + ' (coldest pixel: ' + f(d.p2Min) + ' °C).';
      var q1c = 'The overall spatial gradient (warmer southern/coastal lowlands vs. cooler eastern highlands) persisted across both periods, while the national mean shifted upward from ' + f(d.p1Mean) + ' °C in Period 1 (warmest: ' + fmtProv(cachedProvRankings.warmestP1, 'temp_P1', false) + '; coldest: ' + fmtProv(cachedProvRankings.coldestP1, 'temp_P1', false) + ') to ' + f(d.p2Mean) + ' °C in Period 2.';


      var q2a = 'All provinces warmed (national mean shift: ' + fmtSigned(d.dMean) + ' °C; pixel range: ' + fmtSigned(d.dMin) + ' to ' + fmtSigned(d.dMax) + ' °C). The largest provincial mean increases occurred in ' + fmtProv(cachedProvRankings.fastestWarming, 'warming', true) + '.';
      var q2b = 'Yes. The top 10% fastest-warming pixels warmed by at least ' + fmtSigned(d.dP90) + ' °C, whereas the slowest-warming provinces (' + fmtProv(cachedProvRankings.slowestWarming, 'warming', true) + ') warmed by ' + fmtSigned(d.dP10) + ' °C or less. ' +
        ((d.interiorTempP2 !== null && d.interiorTempP2 !== undefined)
          ? 'Inland areas (> ' + Math.round(d.bufferKm) + ' km from the coast/border) warmed by ' + fmtSigned(d.interiorWarming) + ' °C compared to ' + fmtSigned(d.dMean) + ' °C nationally, reflecting stronger continentality away from maritime moderation.'
          : 'Regional differences reflect elevation, continentality, and proximity to surrounding seas.');


      var q3a = 'As shown in the Task C monthly charts, the entire annual temperature cycle shifted upward in 2000–2020 relative to 1981–1999—producing warmer peak summer temperatures, milder winter averages, and an extended warm season.';
      var q3b = '1st: ' + seasonArr[0].name + ' (' + fmtSigned(seasonArr[0].slope, 3) + ' °C/dec, p=' + seasonArr[0].p.toFixed(3) + '); ' +
                '2nd: ' + seasonArr[1].name + ' (' + fmtSigned(seasonArr[1].slope, 3) + ' °C/dec, p=' + seasonArr[1].p.toFixed(3) + '); ' +
                '3rd: ' + seasonArr[2].name + ' (' + fmtSigned(seasonArr[2].slope, 3) + ' °C/dec, p=' + seasonArr[2].p.toFixed(3) + '); ' +
                '4th: ' + seasonArr[3].name + ' (' + fmtSigned(seasonArr[3].slope, 3) + ' °C/dec, p=' + seasonArr[3].p.toFixed(3) + ').';


      var q4  = 'Across 1981–2020 (N = ' + tr.ann.n + ' annual means, df = ' + tr.ann.df + '), ' + explorer.displayName + ' exhibits an OLS linear warming slope of ' + fmtSigned(tr.ann.slopeDec, 3) + ' °C/decade (cumulative 40-year change: ' + fmtSigned(tr.ann.slopeDec * 4) + ' °C; R² = ' + tr.ann.r2.toFixed(2) + ', ' + tr.ann.sigLabel + ').';


      var q5  = '(1) Elevation–Temperature Gradient: Air pressure and temperature decrease with altitude; across ' + explorer.displayName + ', the spatial temperature–elevation regression slope is ' + fmtSigned(measuredElevSlope) + ' °C per 1,000 m (reflecting elevation combined with latitude and continentality). ' +
                '(2) Maritime Thermal Inertia: Oceans and seas have high heat capacity, moderating coastal temperatures compared to inland plateaus. ' +
                '(3) Snow–Albedo Feedback: Seasonal snow cover at high elevations reflects incoming solar radiation, keeping mountain regions cooler.';


      var q6a = 'A ' + fmtSigned(d.dMean) + ' °C upward shift in mean temperature increases the frequency and intensity of warm extremes, particularly during peak summer months and in urban heat islands.';
      var q6b = 'Higher air temperatures increase atmospheric evaporative demand (potential evapotranspiration), accelerating soil moisture depletion—though full drought risk assessment also requires precipitation and soil-moisture data.';
      var q6c = 'Warmer mountain temperatures can reduce winter snowpack storage, shift peak snowmelt runoff earlier in spring, and increase reservoir evaporation during late summer.';
      var q6d = 'Warmer growing seasons alter crop phenology, raise irrigation water demand, and increase heat stress on rain-fed cereals, orchards, and livestock—supporting targeted investment in efficient irrigation and heat-tolerant cultivars.';


      // Render cards in the UI
      addSequencedCard(qaBox,
        'Question 1: Which regions of ' + explorer.displayName + ' have the highest and lowest mean temperatures? How do these patterns vary between the two periods?',
        [
          { label: '1a. Highest Mean Temperature Regions:', color: '#b2182b', text: q1a },
          { label: '1b. Lowest Mean Temperature Regions:', color: '#2166ac', text: q1b },
          { label: '1c. How Patterns Vary Between Period 1 (1981–1999) and Period 2 (2000–2020):', color: '#145a32', text: q1c }
        ]
      );


      addSequencedCard(qaBox,
        'Question 2: Which regions have experienced the greatest temperature increase? Are there any noticeable regional differences?',
        [
          { label: '2a. Regions with Greatest Temperature Increase:', color: '#b2182b', text: q2a },
          { label: '2b. Noticeable Regional Differences:', color: '#145a32', text: q2b }
        ]
      );


      addSequencedCard(qaBox,
        'Question 3: How does temperature seasonality differ between the two periods? Which seasons show the most significant warming?',
        [
          { label: '3a. How Seasonality Differs Between Period 1 and Period 2:', color: '#1b4f72', text: q3a },
          { label: '3b. Seasons Showing the Largest Warming Slopes (Ranked Fastest to Slowest):', color: '#b2182b', text: q3b }
        ]
      );


      addSequencedCard(qaBox,
        'Question 4: What do the trend analysis results indicate about long-term temperature changes in ' + explorer.displayName + '?',
        [
          { label: '4. Long-Term Trend Indication:', color: '#b2182b', text: q4 }
        ]
      );


      addSequencedCard(qaBox,
        'Question 5: Why are temperatures generally higher in coastal and lowland areas than in mountainous regions?',
        [
          { label: '5. Physical & Geographic Drivers:', color: '#1b4f72', text: q5 }
        ]
      );


      addSequencedCard(qaBox,
        'Question 6: What are the potential implications of the observed temperature changes for climate change, drought risk, water resources, and agriculture in ' + explorer.displayName + '?',
        [
          { label: '6a. Regional Climate & Heat Extremes:', color: '#b2182b', text: q6a },
          { label: '6b. Drought Risk (Temperature Contribution):', color: '#922b21', text: q6b },
          { label: '6c. Water Resources:', color: '#2166ac', text: q6c },
          { label: '6d. Agriculture:', color: '#145a32', text: q6d }
        ]
      );


      // Persist the complete verbatim sequenced answers for Save Files CSV export
      storedQAFull = {
        Q1a_Highest_Mean_Temp_Regions: q1a,
        Q1b_Lowest_Mean_Temp_Regions: q1b,
        Q1c_Period1_vs_Period2_Spatial_Shift: q1c,
        Q2a_Greatest_Temperature_Increase: q2a,
        Q2b_Noticeable_Regional_Differences: q2b,
        Q3a_Seasonality_Difference: q3a,
        Q3b_Seasons_Ranked_By_Warming_Slope: q3b,
        Q4_LongTerm_Trend_Indication: q4,
        Q5_Coastal_Lowland_vs_Mountain_Drivers: q5,
        Q6a_Implications_Climate_Extremes: q6a,
        Q6b_Implications_Drought_Risk: q6b,
        Q6c_Implications_Water_Resources: q6c,
        Q6d_Implications_Agriculture: q6d
      };
    });
  });
}


// ============================================================================
//  DIG DEEPER — CLIMATE EXTREMES & HOTSPOTS (9/10 SCIENTIFIC PRECISION)
// ============================================================================
function showTailExtremes() {
  stageBody.clear();
  stageBody.add(ui.Label({
    value: 'Dig Deeper — Climate Extremes & Hotspots (' + explorer.displayName + ')',
    style: { fontWeight: 'bold', fontSize: '12.5px', color: '#4a235a', margin: '0 0 4px 0' }
  }));


  var bulletsBox = ui.Panel({ style: { margin: '2px 0' } });
  bulletsBox.add(ui.Label({ value: 'Computing spatial tail distribution, baseline exceedances, and uncertainty metrics...', style: { fontSize: '11.5px', color: '#222' } }));
  stageBody.add(bulletsBox);


  if (!cachedStats) cachedStats = explorer.getSpatialStats();
  if (!cachedTrend) cachedTrend = explorer.getTrendData();


  ee.Dictionary({
    stats: cachedStats,
    annualRows: cachedTrend.seriesTable.toList(40),
    monthlyRows: cachedTrend.monthlySeries.toList(480)
  }).evaluate(function(bundle) {
    if (!bundle || !bundle.stats || bundle.stats.dP90 === null) return;
    var st = bundle.stats;
    var p90Thr = Number(st.dP90);


    if (!cachedSeriesRows && bundle.annualRows) {
      cachedSeriesRows  = bundle.annualRows;
      cachedMonthlyRows = bundle.monthlyRows || [];
      cachedTrendSummary = {
        ann: computeOLSStats(cachedSeriesRows, 'temp_C'),
        DJF: computeOLSStats(cachedSeriesRows, 'DJF'),
        MAM: computeOLSStats(cachedSeriesRows, 'MAM'),
        JJA: computeOLSStats(cachedSeriesRows, 'JJA'),
        SON: computeOLSStats(cachedSeriesRows, 'SON')
      };
    }


    explorer.getProvinceRankings(p90Thr).evaluate(function(pr) {
      cachedProvRankings = pr || { hotspotNames: [] };


      var hotspots = explorer.diffMap.updateMask(explorer.diffMap.gte(p90Thr));
      mapWidget.layers().reset();
      mapWidget.layers().add(ui.Map.Layer(explorer.diffMap, { min: -activeDiffRange, max: activeDiffRange, palette: explorer.diffPalette }, 'Overall Change (White = 0.0 °C)', true));
      mapWidget.layers().add(ui.Map.Layer(hotspots, { palette: ['#4a235a'] }, 'Top 10% Warming Tail (>= ' + fmtSigned(p90Thr) + ' °C)', true));
      updateLegend('Change (White=0) + Top 10% Tail (>= ' + fmtSigned(p90Thr) + ' °C)', '-' + activeDiffRange + ' °C', '0.0 °C', '+' + activeDiffRange + ' °C / Tail', explorer.diffPalette);


      var rows  = cachedSeriesRows || [];
      var mRows = cachedMonthlyRows || [];
      var tr    = cachedTrendSummary;


      var p1Vals = [], p2Vals = [];
      rows.forEach(function(r) {
        var y = Number(r.properties.year);
        var t = Number(r.properties.temp_C);
        if (!isNaN(t)) {
          if (y < 2000) p1Vals.push({ year: y, temp: t });
          else p2Vals.push({ year: y, temp: t });
        }
      });


      // Baseline (1981–1999, N = 19) mean, SD, warmest year, and coldest year
      var mean1 = p1Vals.reduce(function(s, v) { return s + v.temp; }, 0) / Math.max(1, p1Vals.length);
      var sd1   = Math.sqrt(p1Vals.reduce(function(s, v) { return s + Math.pow(v.temp - mean1, 2); }, 0) / Math.max(1, p1Vals.length - 1)) || 0.01;
      var max1Obj = p1Vals.reduce(function(best, v) { return v.temp > best.temp ? v : best; }, { year: 1981, temp: -999 });
      var min1Obj = p1Vals.reduce(function(best, v) { return v.temp < best.temp ? v : best; }, { year: 1981, temp:  999 });


      // Comparison (2000–2020, N = 21) mean, SD, and warmest year
      var mean2 = p2Vals.reduce(function(s, v) { return s + v.temp; }, 0) / Math.max(1, p2Vals.length);
      var sd2   = Math.sqrt(p2Vals.reduce(function(s, v) { return s + Math.pow(v.temp - mean2, 2); }, 0) / Math.max(1, p2Vals.length - 1)) || 0.01;
      var max2Obj = p2Vals.reduce(function(best, v) { return v.temp > best.temp ? v : best; }, { year: 2000, temp: -999 });


      // Test 1: Post-baseline years exceeding the 19-year baseline range [min1, max1]
      var warmExceedList = p2Vals.filter(function(v) { return v.temp > max1Obj.temp; });
      var coolExceedList = p2Vals.filter(function(v) { return v.temp < min1Obj.temp; });


      // Test 2: Post-baseline years exceeding the configurable ±2.0σ baseline threshold
      var sigmaTempThr = mean1 + SIGMA_THRESHOLD * sd1;
      var twoSigmaList = p2Vals.map(function(v) {
        return { year: v.year, temp: v.temp, z: (v.temp - mean1) / sd1 };
      }).filter(function(v) { return Math.abs(v.z) >= SIGMA_THRESHOLD; });


      // Calendar-month anomalies (2000–2020 vs. same calendar month in 1981–1999)
      var monthNames = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      var mBase = {};
      for (var m = 1; m <= 12; m++) {
        var sub = mRows.filter(function(r) { return Number(r.properties.year) < 2000 && Number(r.properties.month) === m; })
                       .map(function(r) { return Number(r.properties.temp_C); });
        var mu = sub.reduce(function(s, x) { return s + x; }, 0) / Math.max(1, sub.length);
        var sg = Math.sqrt(sub.reduce(function(s, x) { return s + Math.pow(x - mu, 2); }, 0) / Math.max(1, sub.length - 1)) || 0.01;
        mBase[m] = { mu: mu, sg: sg };
      }


      var monthlyAnoms = [];
      var peakMonthly = { z: 0, label: 'None', temp: 0 };
      mRows.forEach(function(r) {
        var y = Number(r.properties.year);
        var m = Number(r.properties.month);
        var t = Number(r.properties.temp_C);
        if (y >= 2000 && mBase[m] && !isNaN(t)) {
          var z = (t - mBase[m].mu) / mBase[m].sg;
          if (Math.abs(z) >= SIGMA_THRESHOLD) monthlyAnoms.push({ year: y, month: m, z: z, temp: t });
          if (Math.abs(z) > Math.abs(peakMonthly.z)) {
            peakMonthly = { z: z, label: monthNames[m] + ' ' + y, temp: t };
          }
        }
      });


      var cleanName = function(n) {
        var map = { 'North-West Frontier': 'Khyber Pakhtunkhwa', 'Federally Administered Tribal Areas': 'FATA (Merged into KP)' };
        return map[n] || n;
      };
      var hotNames = (cachedProvRankings.hotspotNames || []).map(cleanName);
      var fullProvinceListText = hotNames.length > 0
        ? hotNames.join(', ')
        : 'None (no sub-national province borders found)';


      var seasons = [
        { name: 'Summer (Jun–Aug)', season: 'June–August (JJA)', stat: tr.JJA },
        { name: 'Winter (Dec–Feb)', season: 'December–February (DJF)', stat: tr.DJF },
        { name: 'Spring (Mar–May)', season: 'March–May (MAM)', stat: tr.MAM },
        { name: 'Autumn (Sep–Nov)', season: 'September–November (SON)', stat: tr.SON }
      ].sort(function(a, b) { return Math.abs(b.stat.slopeDec) - Math.abs(a.stat.slopeDec); });


      var leadSeason = seasons[0];
      var f = function(v) { return Number(v).toFixed(2); };
      var sdChangePct = Math.round(((sd2 - sd1) / sd1) * 100);
      var hotspotGap  = Number(st.dP90) - Number(st.dP10);


      bulletsBox.clear();


      function makeKpiTile(bigVal, titleTxt, subTxt, accentColor) {
        var tile = ui.Panel({
          style: { width: '124px', backgroundColor: '#f8f9fa', padding: '6px 7px', margin: '0 4px 6px 0' }
        });
        tile.add(ui.Label({
          value: bigVal,
          style: { fontWeight: 'bold', fontSize: '15px', color: accentColor, margin: '0 0 1px 0', backgroundColor: '#f8f9fa' }
        }));
        tile.add(ui.Label({
          value: titleTxt,
          style: { fontWeight: 'bold', fontSize: '10.5px', color: '#222', margin: '0 0 1px 0', backgroundColor: '#f8f9fa' }
        }));
        tile.add(ui.Label({
          value: subTxt,
          style: { fontSize: '9.8px', color: '#555', margin: '0', backgroundColor: '#f8f9fa' }
        }));
        return tile;
      }


      var kpiRow = ui.Panel({
        widgets: [
          makeKpiTile(warmExceedList.length + ' / ' + p2Vals.length, 'Warm Exceedances', 'Years > 1981–99 max', '#b2182b'),
          makeKpiTile(String(hotNames.length), 'Hotspot Provinces', 'Containing ≥1 tail pixel', '#4a235a'),
          makeKpiTile(fmtSigned(leadSeason.stat.slopeDec) + ' °C', leadSeason.name.split(' ')[0] + ' Trend', 'Per decade (OLS)', '#d95f02'),
          makeKpiTile(String(monthlyAnoms.length), 'Monthly Anomalies', 'Post-2000 ≥ ' + SIGMA_THRESHOLD.toFixed(1) + 'σ', '#1b4f72')
        ],
        layout: ui.Panel.Layout.flow('horizontal'),
        style: { margin: '0 0 2px 0' }
      });
      bulletsBox.add(kpiRow);


      // SECTION 1
      var sec1Def = 'Computed in four steps: (1) calculate pixel-level warming ΔT = T(2000–2020) − T(1981–1999) for every valid grid cell; (2) compute the ' + TAIL_PERCENTILE + 'th percentile of ΔT across ' + explorer.displayName + ' (' + fmtSigned(p90Thr) + ' °C); (3) flag grid cells with ΔT ≥ ' + fmtSigned(p90Thr) + ' °C as purple hotspots; (4) list all ' + hotNames.length + ' provinces intersecting at least one hotspot pixel. Note: Hotspots identify the fastest-warming 10% of grid cells relative to the rest of the country—not necessarily the hottest provinces in absolute °C, nor entire provinces uniformly.';
      addSequencedCard(bulletsBox, '1. Spatial Hotspots (Top ' + (100 - TAIL_PERCENTILE) + '% Warming Tail: ΔT ≥ ' + fmtSigned(p90Thr) + ' °C)', [
        { label: 'Explicit Pixel-Level Definition & Threshold (' + fmtSigned(p90Thr) + ' °C):', color: '#4a235a', text: sec1Def },
        { label: 'Affected Provinces Intersecting Top-10% Hotspot Pixels (' + hotNames.length + ' Provinces):', color: '#1b4f72', text: fullProvinceListText }
      ]);


      addMethodExpander(bulletsBox, 'Top-10% Spatial Hotspot Threshold', [
        { item: 'Input', desc: 'Pixel-level temperature difference map ΔT = mean(2000–2020) − mean(1981–1999)' },
        { item: 'Study Area & Cutoff', desc: explorer.displayName + '; ' + TAIL_PERCENTILE + 'th percentile = ' + fmtSigned(p90Thr) + ' °C' },
        { item: 'Output', desc: 'Binary hotspot mask (ΔT ≥ ' + fmtSigned(p90Thr) + ' °C) and intersecting FAO GAUL Level-1 provinces' },
        { item: 'Limitation', desc: 'Relative national ranking (~11.1 km grid); a province is listed if ≥1 valid grid cell meets the threshold' }
      ]);


      // SECTION 2
      var twoSigmaYearsTxt = twoSigmaList.length > 0
        ? twoSigmaList.map(function(v) { return v.year + ' (' + f(v.temp) + ' °C, ' + fmtSigned(v.z, 1) + 'σ)'; }).join(', ')
        : 'None';


      var sec2TestA = 'Baseline Range (1981–1999, N = 19): Coldest baseline year was ' + min1Obj.year + ' (' + f(min1Obj.temp) + ' °C); warmest baseline year was ' + max1Obj.year + ' (' + f(max1Obj.temp) + ' °C). Comparison Period (2000–2020, N = 21): ' + warmExceedList.length + ' of 21 years exceeded the ' + max1Obj.year + ' baseline maximum (warmest comparison year: ' + max2Obj.year + ' at ' + f(max2Obj.temp) + ' °C), while ' + coolExceedList.length + ' years fell below the ' + min1Obj.year + ' baseline minimum. (These are exceedances of the 19-year baseline, not the entire geological/instrumental record.)';
      var sec2TestB = 'Baseline Mean & SD (1981–1999): Mean = ' + f(mean1) + ' °C, interannual SD = ' + f(sd1) + ' °C (note: SD estimated from N = 19 years has sampling uncertainty). Configurable +' + SIGMA_THRESHOLD.toFixed(1) + 'σ threshold = ' + f(sigmaTempThr) + ' °C. Individual Years Exceeding ±' + SIGMA_THRESHOLD.toFixed(1) + 'σ (' + twoSigmaList.length + ' years): ' + twoSigmaYearsTxt + '. Calendar-Month Anomalies (2000–2020 vs. same month in 1981–1999): ' + monthlyAnoms.length + ' of 252 months exceeded ±' + SIGMA_THRESHOLD.toFixed(1) + 'σ (largest departure: ' + peakMonthly.label + ' at ' + f(peakMonthly.temp) + ' °C, ' + fmtSigned(peakMonthly.z, 1) + 'σ).';


      addSequencedCard(bulletsBox, '2. Historical Extremes (Baseline Range Exceedances vs. ±' + SIGMA_THRESHOLD.toFixed(1) + 'σ Indicator)', [
        { label: 'Test A — Post-Baseline Years Exceeding the 19-Year Baseline Range (1981–1999):', color: '#b2182b', text: sec2TestA },
        { label: 'Test B — Annual & Monthly ±' + SIGMA_THRESHOLD.toFixed(1) + 'σ Anomaly Indicator (Uncertain Baseline SD, N = 19):', color: '#1b4f72', text: sec2TestB }
      ]);


      addMethodExpander(bulletsBox, '±' + SIGMA_THRESHOLD.toFixed(1) + 'σ Anomaly Indicator', [
        { item: 'Input', desc: 'National annual and calendar-month mean temperatures (1981–2020)' },
        { item: 'Baseline Reference', desc: '1981–1999 (N = 19 years); mean = ' + f(mean1) + ' °C, sample SD = ' + f(sd1) + ' °C' },
        { item: 'Method', desc: 'Standardized z-score z = (T − μ_1981–1999) / σ_1981–1999 compared against ±' + SIGMA_THRESHOLD.toFixed(1) + 'σ' },
        { item: 'Limitation', desc: 'Distinct from range-exceedance; N = 19 yields wide confidence intervals on σ, and z-scores reflect a shifting mean' }
      ]);


      // SECTION 3
      var sec3Elev = 'Spatial temperature–elevation relationship: ' + fmtSigned(st.elevSlopeCPerKm) + ' °C per 1,000 m (OLS regression of 2000–2020 mean temperature against MERIT DEM elevation across ' + explorer.displayName + '). This describes the broad geographic relationship across the study area (which also covaries with latitude, continentality, and regional climate) and should not be interpreted as a direct measurement of the physical atmospheric lapse rate.';
      addSequencedCard(bulletsBox, '3. Seasonal, Geographical & Variability Patterns', [
        {
          label: 'Lead Seasonal OLS Trend (' + leadSeason.season + '):',
          color: '#d95f02',
          text: fmtSigned(leadSeason.stat.slopeDec, 3) + ' °C/decade over 1981–2020 (R² = ' + leadSeason.stat.r2.toFixed(2) + ', p = ' + leadSeason.stat.pVal.toFixed(4) + ').'
        },
        {
          label: 'Spatial Temperature–Elevation Relationship (' + fmtSigned(st.elevSlopeCPerKm) + ' °C per 1,000 m):',
          color: '#1b4f72',
          text: sec3Elev
        },
        {
          label: 'Hotspot vs. Coolest-Warming Contrast & Interannual SD Change:',
          color: '#145a32',
          text: '• Spatial Contrast: Top-10% hotspot cells (≥ ' + fmtSigned(p90Thr) + ' °C) warmed by at least ' + fmtSigned(hotspotGap) + ' °C more than the bottom-10% grid cells (≤ ' + fmtSigned(st.dP10) + ' °C).\n' +
                '• Interannual Standard Deviation (SD_annual): Standard deviation of annual mean temperature changed from ' + f(sd1) + ' °C (1981–1999, N = 19) to ' + f(sd2) + ' °C (2000–2020, N = 21), a ' + fmtSigned(sdChangePct, 0) + '% change in un-detrended interannual SD.'
        }
      ]);


      addMethodExpander(bulletsBox, 'Lead Seasonal Trend & Spatial Elevation Slope', [
        { item: 'Seasonal Trend Input', desc: 'Annual ' + leadSeason.season + ' mean temperature (1981–2020, N = 40, df = 38)' },
        { item: 'Seasonal Trend Output', desc: fmtSigned(leadSeason.stat.slopeDec, 3) + ' °C/decade (±' + (1.96 * leadSeason.stat.seDec).toFixed(3) + ' °C/dec 95% OLS CI; p = ' + leadSeason.stat.pVal.toFixed(4) + ')' },
        { item: 'Elevation Regression', desc: 'Pixel-level OLS of 2000–2020 mean °C vs. MERIT DEM elevation (km); confounded by latitude and distance to sea' },
        { item: 'Limitation', desc: 'OLS assumes independent residuals; un-detrended SD_annual includes within-period warming drift' }
      ]);


      // SECTION 4
      var lvl1 = 'Identify unusually warm months relative to each location\'s own 1981–1999 monthly distribution (e.g., departures > +1.5σ to +2.0σ), accounting for local elevation and coastal baselines rather than applying a single national °C cutoff.';
      var lvl2 = 'Temperature anomalies alone cannot establish drought. Combine these temperature anomaly maps with precipitation, soil moisture, and evapotranspiration datasets before diagnosing agricultural or hydrological drought stress.';
      var lvl3 = 'Prioritize areas where irrigation efficiency, water conservation, heat-resilient crop adaptation, and mountain snowpack/reservoir monitoring deserve further local investigation—particularly across the ' + hotNames.length + ' provinces intersecting top-10% warming pixels.';


      addSequencedCard(bulletsBox, '4. What This Could Mean (Three-Level Interpretation Framework)', [
        { label: 'Level 1 — Climate Monitoring (Temperature-Only Application):', color: '#1b4f72', text: lvl1 },
        { label: 'Level 2 — Water & Agricultural Risk Screening (Multi-Variable Requirement):', color: '#922b21', text: lvl2 },
        { label: 'Level 3 — Local Adaptation Planning (Targeted Investigation):', color: '#145a32', text: lvl3 }
      ]);


      // Export complete metrics + full sequenced narrative interpretations
      deeperFeatureToExport = ee.Feature(null, {
        Country: explorer.displayName,
        Hotspot_Percentile_Cutoff: TAIL_PERCENTILE,
        Hotspot_Threshold_C: p90Thr,
        Hotspot_Province_Count: hotNames.length,
        All_Hotspot_Provinces_Full_List: fullProvinceListText,
        Sec1_Hotspot_Definition_And_Methodology: sec1Def,
        Baseline_1981_1999_Mean_C: mean1,
        Baseline_1981_1999_SD_Annual_C: sd1,
        Comparison_2000_2020_SD_Annual_C: sd2,
        Interannual_SD_Change_Pct: sdChangePct,
        Warmest_Baseline_Year: max1Obj.year,
        Warmest_Baseline_Temp_C: max1Obj.temp,
        Coldest_Baseline_Year: min1Obj.year,
        Coldest_Baseline_Temp_C: min1Obj.temp,
        Warmest_Comparison_Year: max2Obj.year,
        Warmest_Comparison_Temp_C: max2Obj.temp,
        Post2000_Years_Exceeding_Baseline_Max: warmExceedList.length,
        Post2000_Years_Below_Baseline_Min: coolExceedList.length,
        Configurable_Sigma_Threshold: SIGMA_THRESHOLD,
        Post2000_Annual_Sigma_Exceedances: twoSigmaList.length,
        Post2000_Monthly_Sigma_Exceedances: monthlyAnoms.length,
        Peak_Monthly_Departure: peakMonthly.label,
        Peak_Monthly_ZScore: peakMonthly.z,
        Sec2_TestA_Range_Exceedances_Narrative: sec2TestA,
        Sec2_TestB_Sigma_Anomalies_Narrative: sec2TestB,
        Spatial_Elev_Temp_Slope_C_per_km: st.elevSlopeCPerKm,
        Sec3_Elevation_Relationship_Narrative: sec3Elev,
        Lead_Season: leadSeason.season,
        Lead_Season_Slope_C_per_dec: leadSeason.stat.slopeDec,
        Lead_Season_pValue: leadSeason.stat.pVal,
        Spatial_Tail_Gap_P90_minus_P10_C: hotspotGap,
        Sec4_Level1_Climate_Monitoring: lvl1,
        Sec4_Level2_MultiVariable_Drought_Screening: lvl2,
        Sec4_Level3_Adaptation_Planning: lvl3
      });
    });
  });
}


// ============================================================================
//  ONE-CLICK VISITED-STAGE SAVE FILES SCREEN (IMMEDIATELY QUEUES ON CLICK)
// ============================================================================
function getStageExportPlan(contextTab) {
  var visitedLabels = [];
  if (stageMilestones.A1)   visitedLabels.push('Task A.1');
  if (stageMilestones.A2)   visitedLabels.push('Task A.2');
  if (stageMilestones.B)    visitedLabels.push('Task B');
  if (stageMilestones.C)    visitedLabels.push('Task C');
  if (stageMilestones.D)    visitedLabels.push('Task D');
  if (stageMilestones.QA && Boolean(storedQAFull))            visitedLabels.push('Questions 1–6');
  if (stageMilestones.TAIL && Boolean(deeperFeatureToExport)) visitedLabels.push('Dig Deeper');


  var visitedSummary = visitedLabels.length > 0
    ? visitedLabels.join(', ')
    : 'Task A.1 (1981–1999 Baseline Mean Temperature)';


  return {
    title: visitedSummary,
    includeA1:    stageMilestones.A1 || contextTab === 'A1',
    includeA2:    stageMilestones.A2,
    includeB:     stageMilestones.B,
    includeC:     stageMilestones.C,
    includeD:     stageMilestones.D,
    includeQA:    stageMilestones.QA && Boolean(storedQAFull),
    includeTail:  stageMilestones.TAIL && Boolean(deeperFeatureToExport),
    includeROI:   true,
    includeAudit: true
  };
}


function showSaveScreen(contextTab) {
  stageBody.clear();
  var plan = getStageExportPlan(contextTab);


  if (plan.includeC && !cachedMonthly) cachedMonthly = explorer.getMonthlyTable();
  if (plan.includeD && !cachedTrend)   cachedTrend   = explorer.getTrendData();
  if (plan.includeQA && !cachedStats)  cachedStats   = explorer.getSpatialStats();


  var statusMsg = queueStageExports(plan);


  stageBody.add(ui.Label({
    value: 'Files Queued in Tasks Tab — ' + explorer.displayName,
    style: { fontWeight: 'bold', fontSize: '12.5px', color: '#145a32', margin: '0 0 4px 0' }
  }));


  addGuidanceBox(
    'Open the orange "Tasks" tab in the top-right corner of Earth Engine and click RUN on each queued row below.',
    'Visited Stages Included: ' + plan.title + '. All outputs, full sequenced Q1–Q6 answers, and the Scientific Audit Trail are queued for your visited stages.'
  );


  var fileListCard = ui.Panel({ style: { backgroundColor: '#f8f9fa', padding: '8px 10px', margin: '0 0 8px 0' } });
  fileListCard.add(ui.Label({
    value: 'Target Google Drive Folder: My Drive / ' + explorer.driveFolder + '/',
    style: { fontWeight: 'bold', fontSize: '11.5px', color: '#1b4f72', margin: '0 0 4px 0', backgroundColor: '#f8f9fa' }
  }));


  var items = [];
  if (plan.includeA1)    items.push('• 01_TaskA1_MeanTemp_1981_1999_GeoTIFF.tif (Task A.1 Baseline map)');
  if (plan.includeA2)    items.push('• 02_TaskA2_MeanTemp_2000_2020_GeoTIFF.tif (Task A.2 Comparison map)');
  if (plan.includeB)     items.push('• 03_TaskB_TempDifference_P2_minus_P1_GeoTIFF.tif (Task B Difference map)');
  if (plan.includeD)     items.push('• 04_TaskD_DecadalWarmingRate_1981_2020_GeoTIFF.tif (Task D 40-year OLS slope map)');
  if (plan.includeC)     items.push('• 05_TaskC_Monthly_Comparison_Table.csv (Task C Jan–Dec averages & warming)');
  if (plan.includeD)     items.push('• 06_TaskD_Annual_And_Seasonal_Series_1981_2020.csv (Task D 40-year annual/seasonal time series)');
  if (plan.includeQA)    items.push('• 07_Complete_Assignment_Report_Q1_to_Q6.csv (Spatial stats, OLS slopes/R²/p-values & full sequenced Q1a–Q6d answers)');
  if (plan.includeROI)   items.push('• 08_StudyArea_Boundary.geojson (Country polygon boundary)');
  if (plan.includeTail)  items.push('• 09_Bonus_Tail_Extremes_Full_Province_List.csv (Hotspot metrics, province list & 4-level interpretation)');
  if (plan.includeAudit) items.push('• 10_Scientific_Audit_Trail_And_Methodology.csv (Data provenance, formulas, statistical limitations & verification)');


  items.forEach(function(it) {
    fileListCard.add(ui.Label({ value: it, style: { fontSize: '10.8px', color: '#222', margin: '0 0 2px 0', backgroundColor: '#f8f9fa' } }));
  });
  stageBody.add(fileListCard);


  stageBody.add(ui.Label({
    value: statusMsg,
    style: { fontSize: '11.5px', color: '#145a32', fontWeight: 'bold', margin: '4px 0 0 0' }
  }));
}


function queueStageExports(plan) {
  var queuedCount = 0;


  var rasters = [];
  if (plan.includeA1) rasters.push({ img: explorer.meanP1,            name: explorer.cleanName + '_01_TaskA1_MeanTemp_1981_1999_GeoTIFF' });
  if (plan.includeA2) rasters.push({ img: explorer.meanP2,            name: explorer.cleanName + '_02_TaskA2_MeanTemp_2000_2020_GeoTIFF' });
  if (plan.includeB)  rasters.push({ img: explorer.diffMap,           name: explorer.cleanName + '_03_TaskB_TempDifference_P2_minus_P1_GeoTIFF' });
  if (plan.includeD)  rasters.push({ img: cachedTrend.decadalTrend, name: explorer.cleanName + '_04_TaskD_DecadalWarmingRate_1981_2020_GeoTIFF' });


  rasters.forEach(function(r) {
    Export.image.toDrive({
      image: r.img.toFloat(), description: r.name, folder: explorer.driveFolder,
      region: explorer.roiGeom, scale: explorer.scale, maxPixels: 1e9, crs: 'EPSG:4326'
    });
    queuedCount++;
  });


  if (plan.includeC) {
    Export.table.toDrive({
      collection: cachedMonthly, description: explorer.cleanName + '_05_TaskC_Monthly_Comparison_Table',
      folder: explorer.driveFolder, fileFormat: 'CSV'
    });
    queuedCount++;
  }


  if (plan.includeD) {
    Export.table.toDrive({
      collection: cachedTrend.seriesTable, description: explorer.cleanName + '_06_TaskD_Annual_And_Seasonal_Series_1981_2020',
      folder: explorer.driveFolder, fileFormat: 'CSV'
    });
    queuedCount++;
  }


  if (plan.includeQA) {
    var tr = cachedTrendSummary || { ann: { slopeDec: 0, seDec: 0, r2: 0, pVal: 1 }, DJF: { slopeDec: 0, pVal: 1 }, MAM: { slopeDec: 0, pVal: 1 }, JJA: { slopeDec: 0, pVal: 1 }, SON: { slopeDec: 0, pVal: 1 } };
    var numericMetrics = ee.Dictionary({
      Country: explorer.displayName,
      Sample_Size_Years_N: tr.ann.n || 40,
      Degrees_Of_Freedom_df: tr.ann.df || 38,
      Annual_Slope_C_dec: tr.ann.slopeDec,
      Annual_Slope_95pct_CI_HalfWidth: 1.96 * (tr.ann.seDec || 0),
      Annual_R2: tr.ann.r2,
      Annual_pValue: tr.ann.pVal,
      DJF_Slope_C_dec: tr.DJF.slopeDec, DJF_pValue: tr.DJF.pVal,
      MAM_Slope_C_dec: tr.MAM.slopeDec, MAM_pValue: tr.MAM.pVal,
      JJA_Slope_C_dec: tr.JJA.slopeDec, JJA_pValue: tr.JJA.pVal,
      SON_Slope_C_dec: tr.SON.slopeDec, SON_pValue: tr.SON.pVal
    });
    var fullReportDict = cachedStats.combine(numericMetrics).combine(ee.Dictionary(storedQAFull));


    Export.table.toDrive({
      collection: ee.FeatureCollection([ee.Feature(null, fullReportDict)]),
      description: explorer.cleanName + '_07_Complete_Assignment_Report_Q1_to_Q6',
      folder: explorer.driveFolder, fileFormat: 'CSV'
    });
    queuedCount++;
  }


  if (plan.includeROI) {
    Export.table.toDrive({
      collection: explorer.roi,
      description: explorer.cleanName + '_08_StudyArea_Boundary',
      folder: explorer.driveFolder, fileFormat: 'GeoJSON'
    });
    queuedCount++;
  }


  if (plan.includeTail) {
    Export.table.toDrive({
      collection: ee.FeatureCollection([deeperFeatureToExport]),
      description: explorer.cleanName + '_09_Bonus_Tail_Extremes_Full_Province_List',
      folder: explorer.driveFolder, fileFormat: 'CSV'
    });
    queuedCount++;
  }


  if (plan.includeAudit) {
    var auditDict = ee.Dictionary({ Country: explorer.displayName }).combine(ee.Dictionary(getAuditTrailContent(explorer.displayName)));
    Export.table.toDrive({
      collection: ee.FeatureCollection([ee.Feature(null, auditDict)]),
      description: explorer.cleanName + '_10_Scientific_Audit_Trail_And_Methodology',
      folder: explorer.driveFolder, fileFormat: 'CSV'
    });
    queuedCount++;
  }


  return '✓ Queued ' + queuedCount + ' visited-stage export task' + (queuedCount === 1 ? '' : 's') + '! Click the "Tasks" tab (top-right) and click RUN on each row to save inside My Drive / ' + explorer.driveFolder + '/';
}


// ============================================================================
//  STEP 5 – LAUNCH & CLEAN STARTUP
// ============================================================================
function launchCountry(countryName) {
  explorer = new ClimateExplorer(countryName);
  cachedStats = null;
  cachedMonthly = null;
  cachedTrend = null;
  cachedSeriesRows = null;
  cachedMonthlyRows = null;
  cachedTrendSummary = null;
  cachedProvRankings = null;
  deeperFeatureToExport = null;
  storedQAFull = null;
  stageMilestones = { A1: false, A2: false, B: false, C: false, D: false, QA: false, TAIL: false };


  progressState = { started: true, trendsDone: false };
  navStatusHint.setValue('Workflow Steps (● = Active | Click "Save Files" anytime to immediately queue visited stages\' files):');
  refreshButtonVisibility();
  startBtn.setLabel('↻ Restart Analysis (Task A.1)');
  navigateToTab('A1');
}


// Starts cleanly on the Welcome Screen — NO analysis runs until Start Analysis is clicked
previewCountryOutline(DEFAULT_COUNTRY);
