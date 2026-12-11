# Global Surface Air Temperature Explorer (1981--2020)

### An interactive, country-level 2-metre air temperature analysis application built with Google Earth Engine

An open-source, interactive climate-analysis application built with
**Google Earth Engine (GEE)** and the **ECMWF ERA5-Land Monthly
Aggregated** dataset.

The application explores 2-metre air temperature over 1981--2020,
comparing a 19-year baseline (1981--1999) with a 21-year comparison
period (2000--2020). Users can select a country, examine spatial
temperature patterns and changes, explore monthly and seasonal
behaviour, inspect long-term OLS trends, investigate selected
climate-extreme indicators, and export analytical outputs to Google
Drive.

**Türkiye is the demonstration case study.** The application includes a
country selector intended to support exploration in other countries,
subject to the geographic coverage and compatibility of the boundary
datasets and the availability of valid data.

The project is designed for students, educators, researchers, GIS
practitioners and citizens who want to explore climate data through an
accessible and inspectable workflow.

------------------------------------------------------------------------

## At a glance

  Item                 Description
  -------------------- ---------------------------------------------
  Application          Interactive Google Earth Engine application
  Language             JavaScript
  Climate dataset      ECMWF ERA5-Land Monthly Aggregated
  Earth Engine asset   `ECMWF/ERA5_LAND/MONTHLY_AGGR`
  Variable             `temperature_2m`
  Variable meaning     2-metre air temperature
  Native unit          Kelvin (K)
  Analysis unit        Degrees Celsius (°C)
  Baseline             1981--1999 (19 years)
  Comparison           2000--2020 (21 years)
  Trend period         1981--2020 (up to 40 annual observations)
  Default study area   Turkey (displayed as Türkiye)
  Main platform        Google Earth Engine Code Editor
  Code licence         MIT

## What the application does

### Task A --- Period mean temperature maps

-   Calculates and displays mean 2-metre air temperature for 1981--1999
    and 2000--2020.
-   Uses a comparable visualization range to help users compare the two
    periods.
-   Summarises spatial temperature statistics for the selected country.

### Task B --- Temperature difference

-   Calculates pixel-level change as:

    `ΔT = mean temperature (2000–2020) − mean temperature (1981–1999)`

-   Displays warming and cooling patterns using a diverging colour
    palette.

-   Summarises the spatial distribution of temperature differences,
    including the proportion of valid pixels with positive and negative
    changes.

### Task C --- Monthly climatology

-   Compares January--December mean temperatures between the baseline
    and comparison periods.
-   Calculates the monthly difference between the two period
    climatologies.
-   Exports the monthly comparison table.

### Task D --- Long-term and seasonal trends

-   Builds annual and seasonal temperature series for 1981--2020.
-   Examines annual mean temperature and the four meteorological
    seasons:
    -   Winter: DJF (December--February)
    -   Spring: MAM (March--May)
    -   Summer: JJA (June--August)
    -   Autumn: SON (September--November)
-   Calculates national OLS trend statistics, including slope in °C per
    decade, R², t-statistic, degrees of freedom and a two-tailed
    p-value.
-   Produces a pixel-level decadal OLS trend raster.

### Dig Deeper --- hotspots and selected extreme indicators

-   Identifies the upper tail of pixel-level warming differences using a
    percentile threshold (90th percentile by default).
-   Lists administrative areas intersecting at least one identified
    hotspot pixel.
-   Compares post-baseline annual temperatures with the minimum and
    maximum of the 1981--1999 baseline.
-   Calculates annual and calendar-month anomaly indicators using a
    configurable standard-deviation multiplier (2.0 by default).
-   Examines the spatial relationship between elevation and 2000--2020
    mean temperature using the MERIT DEM.
-   Compares interannual standard deviations between the two periods.

The hotspot percentile and sigma multiplier can be changed in the **USER
SETTINGS** section at the top of the JavaScript file.

------------------------------------------------------------------------

## Türkiye demonstration results

The accompanying course report presents the following results for
Türkiye using the specified dataset, periods and methods.

  Indicator                                                       Reported result
  ------------------------------------------------------------ ------------------
  Baseline national mean (1981--1999)                                     9.99 °C
  Comparison national mean (2000--2020)                                  10.95 °C
  Difference between period means                                        +0.96 °C
  Annual OLS trend (1981--2020)                                  +0.517 °C/decade
  Annual trend R²                                                            0.52
  Annual trend p-value                                                    \<0.001
  Fastest-warming season                                             Summer (JJA)
  Summer OLS trend                                               +0.594 °C/decade
  90th-percentile warming threshold                                      +1.21 °C
  Provinces intersecting at least one top-tail hotspot pixel                   33

These are **case-study outputs**, not universal values. They depend on
the selected area, dataset, period definitions, spatial processing
scale, masks and statistical methods. Consult the accompanying report
and exported tables for the detailed results and interpretation.

------------------------------------------------------------------------

## Data source

The application uses the Earth Engine collection:

`ECMWF/ERA5_LAND/MONTHLY_AGGR`

Selected band:

`temperature_2m`

This band represents air temperature at 2 metres above the surface. It
is **not land-surface temperature**.

The source values are in Kelvin. The application converts them to
Celsius using:

`T (°C) = T (K) − 273.15`

ERA5-Land is a land reanalysis produced by replaying the land component
of the ERA5 reanalysis, using ERA5 atmospheric forcing. ERA5 assimilates
observations from multiple observing systems; ERA5-Land itself should
not be described as independently assimilating all station, balloon and
satellite observations.

The dataset has a nominal grid spacing of approximately 0.1° (about 11.1
km at the equator). This is a gridded reanalysis estimate, not a direct
thermometer reading at every pixel.

Dataset documentation: [Google Earth Engine --- ERA5-Land Monthly
Aggregated](https://developers.google.com/earth-engine/datasets/catalog/ECMWF_ERA5_LAND_MONTHLY_AGGR)

Dataset paper: Muñoz-Sabater, J. et al. (2021). ERA5-Land: a
state-of-the-art global reanalysis dataset for land applications. *Earth
System Science Data*, 13, 4349--4383.
https://doi.org/10.5194/essd-13-4349-2021

------------------------------------------------------------------------

## Period definitions and calculations

  ------------------------------------------------------------------------
  Period           Start date       End date               Included months
                   (inclusive)      (exclusive)      
  ---------------- ---------------- ---------------- ---------------------
  Baseline         1981-01-01       2000-01-01                         228

  Comparison       2000-01-01       2021-01-01                         252

  Trend analysis   1981--2020                              Up to 40 annual
                                                                    values
  ------------------------------------------------------------------------

The script uses exclusive end dates in `filterDate`, so the baseline
includes all of December 1999 and the comparison period includes all of
December 2020. December 1980 is also loaded to calculate DJF winter
values for 1981.

### Trend statistics

The national trend calculation uses Ordinary Least Squares (OLS)
regression on valid annual or seasonal values. The slope is multiplied
by 10 to express the result in °C per decade. For simple OLS with an
intercept, the residual degrees of freedom are `N − 2`; with 40 valid
annual observations, `df = 38`.

The application calculates a two-tailed Student's t-test p-value for the
OLS slope. The p-value is conditional on the model assumptions; it is
not the probability that climate change is "random" or that the result
is false. Climate time series may exhibit serial correlation, which can
make conventional OLS standard errors and p-values too optimistic.
Statistical significance alone does not establish the cause of a trend.

The application also reports an approximate 95% OLS slope interval using
1.96 times the estimated slope standard error. This is a
normal-multiplier approximation, not an exact small-sample Student's t
confidence interval.

### Hotspots and anomaly indicators

-   **Hotspot:** a valid pixel whose period-to-period warming difference
    is at or above the selected percentile threshold. At the default
    90th percentile, this identifies the upper tail of warming
    differences within the selected study area. It does not identify the
    hottest places in absolute temperature.
-   **Annual/monthly anomaly:** a value compared with the corresponding
    baseline mean and standard deviation. The default threshold is ±2.0
    standard deviations. This is an exploratory statistical indicator,
    not a universal physical definition of an extreme event.
-   **Baseline range exceedance:** a comparison-period annual mean above
    the warmest or below the coldest annual mean in the 1981--1999
    baseline. This is distinct from a sigma-based anomaly and does not
    mean unprecedented across the full historical or geological record.

------------------------------------------------------------------------

## How to run

1.  Sign in to [Google Earth
    Engine](https://code.earthengine.google.com/).
2.  Open `Global_Surface_Air_Temperature_Explorer.js` from this
    repository.
3.  Copy the complete script into a new script in the Earth Engine Code
    Editor.
4.  Click **Run**.
5.  Select a country from the country dropdown. The default is Turkey.
6.  Click **Start Analysis** and navigate through the available stages.
7.  When ready, open **Save Files**.
8.  Open the Earth Engine **Tasks** tab and click **Run** for each
    export task you want to execute.

Google Earth Engine access and authentication are required. Export tasks
are queued by the script but must be started by the user in the Tasks
interface. Depending on which stages have been visited, the export
workflow can queue the relevant outputs.

### Customise the analysis

At the beginning of the JavaScript file, the **USER SETTINGS** section
contains:

``` javascript
var DEFAULT_COUNTRY = 'Turkey';
var PERIOD_1_START  = '1981-01-01';
var PERIOD_1_END    = '2000-01-01';
var PERIOD_2_START  = '2000-01-01';
var PERIOD_2_END    = '2021-01-01';
var TAIL_PERCENTILE = 90;
var SIGMA_THRESHOLD = 2.0;
```

Change these values to explore another country, adjust the periods or
test a different hotspot percentile or anomaly multiplier. If changing
periods, ensure that the trend-series construction and seasonal
calculations remain consistent with the intended dates; the current
annual trend workflow is specifically built for 1981--2020.

------------------------------------------------------------------------

## Exports

The **Save Files** workflow can queue the following outputs to a
country-specific Google Drive folder:

  -----------------------------------------------------------------------
  Export                  Format                  Content
  ----------------------- ----------------------- -----------------------
  01 --- Baseline mean    GeoTIFF                 1981--1999 mean
  temperature                                     temperature

  02 --- Comparison mean  GeoTIFF                 2000--2020 mean
  temperature                                     temperature

  03 --- Temperature      GeoTIFF                 Period 2 minus Period 1
  difference                                      

  04 --- Decadal warming  GeoTIFF                 Pixel-level OLS trend
  rate                                            in °C/decade

  05 --- Monthly          CSV                     January--December
  comparison table                                climatology and
                                                  differences

  06 --- Annual and       CSV                     Annual, DJF, MAM, JJA
  seasonal series                                 and SON values

  07 --- Assignment       CSV                     Spatial statistics,
  findings                                        trend statistics and
                                                  Q1--Q6 findings

  08 --- Study-area       GeoJSON                 Selected country
  boundary                                        boundary

  09 --- Tail extremes    CSV                     Hotspot metrics,
  and province list                               affected provinces and
                                                  interpretation

  10 --- Scientific audit CSV                     Data provenance,
  trail                                           formulas, statistical
                                                  limitations and
                                                  verification notes
  -----------------------------------------------------------------------

The export plan is stage-aware: outputs for analysis stages that have
not been visited may not be queued. The boundary and audit-trail exports
are included by the Save Files workflow. After queuing, users must run
the tasks in Earth Engine.

------------------------------------------------------------------------

## Repository contents

-   `Global_Surface_Air_Temperature_Explorer.js` --- main interactive
    Google Earth Engine application.
-   `Assignment_1_GoogleEarthCode_MuhammadWaqas_Shabir.pdf` --- 60-page
    course report containing the Türkiye case study, maps, charts,
    discussion, deeper analysis, scientific audit trail and code.
-   `LICENSE` --- MIT licence.
-   `README.md` --- project overview, methodology and instructions.

The repository may also contain exported case-study rasters, tables or
boundary files. These are supporting outputs; they are not all required
to run the application.

------------------------------------------------------------------------

## Scientific limitations and responsible interpretation

1.  **Grid resolution:** ERA5-Land has nominal grid spacing of about
    0.1°. A processing scale finer than the native grid does not create
    finer climate information. Narrow valleys, mountain peaks and
    coastal microclimates may be smoothed.
2.  **Reanalysis estimates:** Values represent gridded reanalysis
    estimates, not direct station observations at each pixel.
3.  **Country and province boundaries:** Country selection uses
    `USDOS/LSIB_SIMPLE/2017`; subnational analysis uses
    `FAO/GAUL/2015/level1`. Administrative coverage and alignment vary
    by country. Province-level outputs may therefore be unavailable or
    incomplete outside supported areas.
4.  **Scale and aggregation:** The script selects a
    country-size-dependent processing scale and uses `bestEffort` for
    several regional reductions. Earth Engine may use a coarser scale
    when needed to complete a reduction; results should be interpreted
    with this processing behaviour in mind.
5.  **OLS assumptions:** Trend p-values rely on regression assumptions.
    Serial correlation, non-normal residuals, missing years and other
    issues can affect inference.
6.  **Anomaly baseline:** The baseline contains 19 annual observations,
    so its estimated standard deviation has sampling uncertainty.
    Monthly anomaly comparisons use the corresponding calendar month in
    the baseline.
7.  **Elevation relationship:** The temperature--elevation regression is
    a spatial association. Latitude, distance from the sea and regional
    climate also vary with elevation, so the result is not a direct
    measurement of the atmospheric lapse rate.
8.  **Drought and impacts:** Temperature anomalies alone cannot diagnose
    agricultural or hydrological drought. Precipitation, soil moisture,
    evapotranspiration and water-resource information are needed for a
    fuller assessment.
9.  **Attribution:** This analysis describes temperature patterns and
    trends. It does not independently attribute observed changes to
    human influence or natural variability.

Users should inspect the methods and exported outputs before using
results for research, policy or operational decisions.

------------------------------------------------------------------------

## Independent verification

The application is designed to support inspection and reproduction:

1.  Use the Earth Engine **Inspector** to inspect the value of the
    currently selected image layer at a map location. This is a gridded
    reanalysis value at the selected pixel and processing scale, not a
    raw station measurement.

2.  Check the pixel arithmetic on matching pixels and masks:

    `Baseline mean + Period difference = Comparison mean`

3.  Export the available GeoTIFF and CSV outputs and independently
    recompute selected statistics in Python, R or spreadsheet software.

4.  Review the Scientific Audit Trail export for the data source,
    formulas, thresholds, assumptions and limitations.

------------------------------------------------------------------------

## Acknowledgements and references

This project uses Copernicus Climate Change Service information from the
ERA5-Land dataset.

Please consult the dataset documentation and applicable Copernicus terms
for current attribution and usage requirements:

-   [ERA5-Land Monthly Aggregated --- Earth Engine
    catalogue](https://developers.google.com/earth-engine/datasets/catalog/ECMWF_ERA5_LAND_MONTHLY_AGGR)
-   Muñoz-Sabater, J. et al. (2021). ERA5-Land: a state-of-the-art
    global reanalysis dataset for land applications. *Earth System
    Science Data*, 13, 4349--4383.
    https://doi.org/10.5194/essd-13-4349-2021

------------------------------------------------------------------------

## Citation

If you use or adapt this application in teaching, research or other
work, please cite:

Shabir, M. W. (2026). *Global Surface Air Temperature Explorer
(1981--2020): An Interactive Google Earth Engine Application*. Master of
Earth System Science, Istanbul Technical University.

Repository:
https://github.com/waqasshabir2/global-surface-air-temperature-explorer-gee

------------------------------------------------------------------------

## Contributing

Suggestions, bug reports, methodological improvements and
country-specific adaptations are welcome.

If you extend the application, please document changes to datasets,
periods, thresholds, processing scales or statistical methods so that
others can understand and reproduce the results.

**Explore. Understand. Verify. Adapt. Share.**
