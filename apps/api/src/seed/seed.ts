import bcrypt from 'bcryptjs';
import {
  compareWhatIfScenario,
  createSeededRng,
  estimateYield,
  findCropProfile,
  growthStageFromPercent,
  simulateNextReading,
} from '@farmtwin/simulation-engine';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { logger } from '../config/logger';
import {
  Budget,
  CropCycle,
  Expense,
  Farm,
  FarmPlot,
  IrrigationLog,
  IrrigationSchedule,
  KnowledgeArticle,
  Notification,
  Recommendation,
  Sensor,
  SensorReading,
  Simulation,
  SimulationScenario,
  User,
} from '../models';
import { seedCropCatalog } from '../services/crops.service';

export async function runDemoSeedIfEmpty(): Promise<void> {
  // 1. Seed 14+ crop profiles idempotently
  await seedCropCatalog();

  // 2. Demo users (fictional Gujarat accounts)
  const demoPassword = await bcrypt.hash('FarmTwin@2026', 10);

  const farmer =
    (await User.findOne({ email: 'farmer@farmtwin.demo' })) ??
    (await User.create({
      name: 'Rajesh Patel (Demo Farmer)',
      email: 'farmer@farmtwin.demo',
      passwordHash: demoPassword,
      role: 'farmer',
      language: 'en',
      region: 'Rajkot, Gujarat',
      phone: '+91 98250 00001',
      emailVerified: true,
    }));

  const expert =
    (await User.findOne({ email: 'expert@farmtwin.demo' })) ??
    (await User.create({
      name: 'Dr. Meera Desai (Demo Expert)',
      email: 'expert@farmtwin.demo',
      passwordHash: demoPassword,
      role: 'expert',
      language: 'en',
      region: 'Anand, Gujarat',
      phone: '+91 98250 00002',
      emailVerified: true,
    }));

  (await User.findOne({ email: 'admin@farmtwin.demo' })) ??
    (await User.create({
      name: 'Vikram Shah (Demo Admin)',
      email: 'admin@farmtwin.demo',
      passwordHash: demoPassword,
      role: 'admin',
      language: 'en',
      region: 'Ahmedabad, Gujarat',
      phone: '+91 98250 00003',
      emailVerified: true,
    }));

  // 3. Seed 3 Gujarat demo farms if none exist for demo farmer
  const existingFarms = await Farm.countDocuments({ ownerId: farmer._id });
  if (existingFarms > 0) return;

  const farmsSpec = [
    {
      name: 'Saurashtra Green Twin',
      location: 'Gondal Road, Rajkot',
      district: 'Rajkot',
      state: 'Gujarat',
      coordinates: { lat: 22.075, lng: 70.793 },
      totalArea: 12,
      areaUnit: 'acre' as const,
      bighaToAcre: 0.4,
      areaInAcres: 12,
      soilType: 'black_cotton' as const,
      irrigationMethod: 'drip' as const,
      waterTankCapacityLiters: 3000000,
      currentTankLevelPercent: 72,
      gridCols: 6,
      gridRows: 4,
      assets: [
        { id: 'tank-1', type: 'water_tank' as const, label: 'Overhead Tank 120kL', x: 8, y: 14, capacityLiters: 120000, status: 'online' as const },
        { id: 'pump-1', type: 'pump' as const, label: 'Solar Drip Pump', x: 18, y: 14, status: 'online' as const },
        { id: 'sens-m1', type: 'sensor' as const, label: 'Moisture N1', x: 34, y: 40, sensorType: 'soil_moisture' as const, status: 'online' as const },
        { id: 'sens-m2', type: 'sensor' as const, label: 'Moisture N2', x: 70, y: 58, sensorType: 'soil_moisture' as const, status: 'online' as const },
        { id: 'pipe-1', type: 'pipeline' as const, label: 'Mainline Drip Header', x: 45, y: 22, status: 'online' as const },
        { id: 'eq-1', type: 'equipment' as const, label: 'Weather Mast', x: 84, y: 18, status: 'online' as const },
      ],
      plots: [
        { name: 'Plot A — North', cropName: 'Groundnut', area: 4, gridX: 0, gridY: 0, gridW: 3, gridH: 2, growthPercent: 58, soilMoisture: 54, soilPh: 6.7 },
        { name: 'Plot B — East', cropName: 'Cotton', area: 5, gridX: 3, gridY: 0, gridW: 3, gridH: 2, growthPercent: 44, soilMoisture: 46, soilPh: 7.2 },
        { name: 'Plot C — South', cropName: 'Cumin', area: 3, gridX: 0, gridY: 2, gridW: 4, gridH: 2, growthPercent: 72, soilMoisture: 38, soilPh: 7.4 },
      ],
    },
    {
      name: 'Charotar Precision Farm',
      location: 'Vidyanagar Belt, Anand',
      district: 'Anand',
      state: 'Gujarat',
      coordinates: { lat: 22.564, lng: 72.928 },
      totalArea: 20,
      areaUnit: 'bigha' as const,
      bighaToAcre: 0.4,
      areaInAcres: 8,
      soilType: 'alluvial' as const,
      irrigationMethod: 'sprinkler' as const,
      waterTankCapacityLiters: 400000,
      currentTankLevelPercent: 64,
      gridCols: 6,
      gridRows: 4,
      assets: [
        { id: 'tank-c1', type: 'water_tank' as const, label: 'Storage Sump 80kL', x: 10, y: 18, capacityLiters: 80000, status: 'online' as const },
        { id: 'sens-c1', type: 'sensor' as const, label: 'Temp & RH Node', x: 52, y: 45, sensorType: 'air_temperature' as const, status: 'online' as const },
      ],
      plots: [
        { name: 'Plot 1 — Wheat Block', cropName: 'Wheat', area: 4.5, gridX: 0, gridY: 0, gridW: 3, gridH: 3, growthPercent: 62, soilMoisture: 56, soilPh: 6.9 },
        { name: 'Plot 2 — Potato Block', cropName: 'Potato', area: 3.5, gridX: 3, gridY: 0, gridW: 3, gridH: 3, growthPercent: 39, soilMoisture: 60, soilPh: 6.3 },
      ],
    },
    {
      name: 'Banaskantha Spice Twin',
      location: 'Unjha Corridor, Mehsana',
      district: 'Mehsana',
      state: 'Gujarat',
      coordinates: { lat: 23.803, lng: 72.391 },
      totalArea: 6.5,
      areaUnit: 'acre' as const,
      bighaToAcre: 0.4,
      areaInAcres: 6.5,
      soilType: 'sandy_loam' as const,
      irrigationMethod: 'drip' as const,
      waterTankCapacityLiters: 60000,
      currentTankLevelPercent: 48,
      gridCols: 6,
      gridRows: 4,
      assets: [
        { id: 'tank-b1', type: 'water_tank' as const, label: 'Farm Pond Intake', x: 14, y: 20, capacityLiters: 60000, status: 'warning' as const },
      ],
      plots: [
        { name: 'Spice Block A', cropName: 'Cumin', area: 3.5, gridX: 0, gridY: 0, gridW: 3, gridH: 2, growthPercent: 52, soilMoisture: 34, soilPh: 7.6 },
        { name: 'Castor Block B', cropName: 'Castor', area: 3, gridX: 3, gridY: 0, gridW: 3, gridH: 2, growthPercent: 41, soilMoisture: 43, soilPh: 7.1 },
      ],
    },
  ];

  for (const spec of farmsSpec) {
    const farm = await Farm.create({
      ownerId: farmer._id,
      sharedWith: [{ userId: expert._id, permission: 'comment' }],
      name: spec.name,
      location: spec.location,
      district: spec.district,
      state: spec.state,
      coordinates: spec.coordinates,
      totalArea: spec.totalArea,
      areaUnit: spec.areaUnit,
      bighaToAcre: spec.bighaToAcre,
      areaInAcres: spec.areaInAcres,
      soilType: spec.soilType,
      irrigationMethod: spec.irrigationMethod,
      waterTankCapacityLiters: spec.waterTankCapacityLiters,
      currentTankLevelPercent: spec.currentTankLevelPercent,
      gridCols: spec.gridCols,
      gridRows: spec.gridRows,
      assets: spec.assets,
      isDemoData: true,
    });

    const createdPlots: Array<InstanceType<typeof FarmPlot>> = [];
    for (const p of spec.plots) {
      const crop = findCropProfile(p.cropName);
      const y = estimateYield({
        crop,
        areaAcres: p.area,
        soilType: spec.soilType,
        irrigationMethod: spec.irrigationMethod,
        temperatureC: 29,
        soilMoisture: p.soilMoisture,
        soilPh: p.soilPh,
        nitrogen: crop.nutrientTarget.n,
        phosphorus: crop.nutrientTarget.p,
        potassium: crop.nutrientTarget.k,
        growthProgressPercent: p.growthPercent,
      });

      const plot = await FarmPlot.create({
        farmId: farm._id,
        name: p.name,
        cropName: crop.name,
        area: p.area,
        areaUnit: 'acre',
        areaInAcres: p.area,
        soilType: spec.soilType,
        irrigationMethod: spec.irrigationMethod,
        gridX: p.gridX,
        gridY: p.gridY,
        gridW: p.gridW,
        gridH: p.gridH,
        plantedDate: new Date(Date.now() - Math.round((p.growthPercent / 100) * crop.growthDurationDays) * 86400000),
        growthPercent: p.growthPercent,
        growthStage: growthStageFromPercent(p.growthPercent),
        soilMoisture: p.soilMoisture,
        soilPh: p.soilPh,
        nitrogen: crop.nutrientTarget.n,
        phosphorus: crop.nutrientTarget.p,
        potassium: crop.nutrientTarget.k,
        stressScore: p.soilMoisture < 38 ? 34 : 16,
        healthStatus: p.soilMoisture < 38 ? 'moderate' : 'optimal',
        estimatedYieldKg: y.expectedYieldKg,
      });
      createdPlots.push(plot);

      await CropCycle.create({
        farmId: farm._id,
        plotId: plot._id,
        cropName: crop.name,
        season: crop.seasons[0] ?? 'kharif',
        startedAt: plot.plantedDate ?? new Date(),
        expectedHarvestAt: new Date(Date.now() + Math.max(12, Math.round(((100 - p.growthPercent) / 100) * crop.growthDurationDays)) * 86400000),
        status: 'active',
        currentStage: plot.growthStage,
        growthPercent: plot.growthPercent,
        startPercent: plot.growthPercent,
      });
    }

    // Sensors + 24 historical readings using deterministic seed
    const sensorDefs = [
      { name: 'Moisture Node A', type: 'soil_moisture' as const, unit: '%', x: 34, y: 40, min: 20, max: 85 },
      { name: 'Soil Temp Probe', type: 'soil_temperature' as const, unit: '°C', x: 40, y: 60, min: 10, max: 40 },
      { name: 'Air Temp Station', type: 'air_temperature' as const, unit: '°C', x: 75, y: 20, min: 8, max: 43 },
      { name: 'Humidity Sensor', type: 'humidity' as const, unit: '%', x: 76, y: 24, min: 15, max: 95 },
      { name: 'Soil pH Probe', type: 'soil_ph' as const, unit: 'pH', x: 52, y: 62, min: 5.5, max: 8.2 },
      { name: 'NPK Nitrogen Node', type: 'npk_nitrogen' as const, unit: 'mg/kg', x: 60, y: 44, min: 20, max: 200 },
      { name: 'Light Pyranometer', type: 'light_intensity' as const, unit: 'lux', x: 85, y: 15, min: 0, max: 100000 },
      { name: 'Rain Gauge', type: 'rainfall' as const, unit: 'mm', x: 88, y: 20, min: 0, max: 60 },
      { name: 'Water Tank Ultrasonic', type: 'water_tank_level' as const, unit: '%', x: 10, y: 16, min: 15, max: 100 },
      { name: 'Mainline Flow Meter', type: 'water_flow' as const, unit: 'L/min', x: 22, y: 18, min: 0, max: 250 },
    ];

    const rng = createSeededRng(`seed-${spec.name}`);
    let prev: Record<string, number> = { soilMoisture: createdPlots[0]?.soilMoisture ?? 52, waterTankLevel: spec.currentTankLevelPercent };
    const readings = [];
    for (let i = 23; i >= 0; i--) {
      const ts = new Date(Date.now() - i * 3600000);
      const r = simulateNextReading({
        previous: prev,
        hourOfDay: ts.getHours(),
        season: 'kharif',
        soilType: spec.soilType,
        irrigationMethod: spec.irrigationMethod,
        rng,
      });
      prev = {
        soilMoisture: r.soilMoisture,
        soilTemperature: r.soilTemperature,
        soilPh: r.soilPh,
        nitrogen: r.nitrogen,
        phosphorus: r.phosphorus,
        potassium: r.potassium,
        waterTankLevel: r.waterTankLevel,
      };
      readings.push({ farmId: farm._id, ...r, timestamp: ts });
    }
    await SensorReading.insertMany(readings);
    const latest = readings[readings.length - 1];

    const mapVal: Record<string, number> = {
      soil_moisture: latest.soilMoisture,
      soil_temperature: latest.soilTemperature,
      air_temperature: latest.airTemperature,
      humidity: latest.humidity,
      soil_ph: latest.soilPh,
      npk_nitrogen: latest.nitrogen,
      light_intensity: latest.lightIntensity,
      rainfall: latest.rainfall,
      water_tank_level: latest.waterTankLevel,
      water_flow: latest.waterFlow,
    };

    await Sensor.insertMany(
      sensorDefs.map((s) => ({
        farmId: farm._id,
        plotId: createdPlots[0]?._id ?? null,
        name: s.name,
        type: s.type,
        unit: s.unit,
        positionX: s.x,
        positionY: s.y,
        minLimit: s.min,
        maxLimit: s.max,
        lastValue: mapVal[s.type] ?? 0,
        lastReadingAt: latest.timestamp,
        status: 'online',
        isSimulated: true,
      }))
    );

    await Simulation.create({
      farmId: farm._id,
      userId: farmer._id,
      status: 'paused',
      seed: `seed-${spec.name.toLowerCase().replace(/\s+/g, '-')}`,
      speedMultiplier: 1,
      intervalMs: 8000,
      season: 'kharif',
      simulatedHour: new Date().getHours(),
      tickCount: 24,
    });

    // Schedules & logs
    if (createdPlots[0]) {
      await IrrigationSchedule.create({
        farmId: farm._id,
        plotId: createdPlots[0]._id,
        method: spec.irrigationMethod,
        scheduledAt: new Date(Date.now() + 18 * 3600000),
        durationMinutes: 55,
        volumeLiters: 18500,
        isAutomatic: true,
        status: 'scheduled',
        notes: 'Scheduled evening drip/sprinkler cycle to minimize evaporation.',
      });
      await IrrigationLog.create([
        {
          farmId: farm._id,
          plotId: createdPlots[0]._id,
          method: spec.irrigationMethod,
          volumeLiters: 16200,
          durationMinutes: 48,
          moistureBefore: 41,
          moistureAfter: 56,
          source: 'scheduled',
          executedAt: new Date(Date.now() - 2 * 86400000),
        },
        {
          farmId: farm._id,
          plotId: createdPlots[0]._id,
          method: spec.irrigationMethod,
          volumeLiters: 14800,
          durationMinutes: 42,
          moistureBefore: 44,
          moistureAfter: 58,
          source: 'manual',
          executedAt: new Date(Date.now() - 5 * 86400000),
        },
      ]);
    }

    // Expenses & Budget
    const now = Date.now();
    await Expense.insertMany([
      { farmId: farm._id, ownerId: farmer._id, cropName: createdPlots[0]?.cropName, category: 'seeds', amount: 18500, date: new Date(now - 38 * 86400000), description: 'Certified seed stock (demo record)' },
      { farmId: farm._id, ownerId: farmer._id, cropName: createdPlots[0]?.cropName, category: 'fertilizers', amount: 14200, date: new Date(now - 26 * 86400000), description: 'Basal & top-dress nutrition (demo)' },
      { farmId: farm._id, ownerId: farmer._id, category: 'labour', amount: 22000, date: new Date(now - 14 * 86400000), description: 'Sowing, weeding & field ops' },
      { farmId: farm._id, ownerId: farmer._id, category: 'electricity', amount: 6400, date: new Date(now - 9 * 86400000), description: 'Pump power billing (demo)' },
      { farmId: farm._id, ownerId: farmer._id, category: 'irrigation', amount: 9800, date: new Date(now - 4 * 86400000), description: 'Drip lateral filter maintenance' },
    ]);

    await Budget.create({
      farmId: farm._id,
      ownerId: farmer._id,
      name: 'Kharif/Rabi Seasonal Budget (Demo)',
      periodType: 'seasonal',
      season: 'kharif',
      startDate: new Date(now - 60 * 86400000),
      endDate: new Date(now + 90 * 86400000),
      limitAmount: 110000,
    });

    // Saved What-If Scenario
    const scenarioParams = {
      rainfallChangePercent: -25,
      temperatureDeltaC: 3.5,
      irrigationChangePercent: -15,
      cropOverride: createdPlots[0]?.cropName === 'Cotton' ? 'Groundnut' : 'Cumin',
      irrigationMethodOverride: 'drip' as const,
      fertilizerCostChangePercent: 8,
      sellingPriceChangePercent: 0,
      droughtDays: 10,
      humidityDeltaPercent: -8,
    };
    const comparison = compareWhatIfScenario(
      {
        cropName: createdPlots[0]?.cropName ?? 'Groundnut',
        areaAcres: createdPlots[0]?.areaInAcres ?? 4,
        soilType: spec.soilType,
        irrigationMethod: spec.irrigationMethod,
        temperatureC: latest.airTemperature,
        soilMoisture: latest.soilMoisture,
        humidity: latest.humidity,
        soilPh: latest.soilPh,
        nitrogen: latest.nitrogen,
        phosphorus: latest.phosphorus,
        potassium: latest.potassium,
        baselineExpenseInr: 70900,
      },
      scenarioParams
    );

    await SimulationScenario.create({
      farmId: farm._id,
      plotId: createdPlots[0]?._id ?? null,
      ownerId: farmer._id,
      name: 'Dry Spell + Drip Upgrade Stress Test',
      description: 'Tests -25% rainfall, +3.5°C warming, and crop switch resilience without altering live farm.',
      parameters: scenarioParams,
      comparison,
    });

    await Recommendation.create({
      farmId: farm._id,
      plotId: createdPlots[0]?._id ?? null,
      ruleId: 'RULE_OPTIMIZE_IRRIGATION',
      title: `Evening irrigation recommended for ${spec.name}`,
      explanation: `Simulated daytime evapotranspiration rises above 5 mm/day; evening irrigation reduces surface evaporation loss.`,
      suggestedAction: 'Keep scheduled irrigation windows between 18:00 and 21:00 local time.',
      severity: 'info',
      status: 'active',
      source: 'engine',
      supportingValues: { soilMoisture: latest.soilMoisture, airTemperature: latest.airTemperature },
    });

    await Notification.create({
      userId: farmer._id,
      farmId: farm._id,
      type: 'irrigation_reminder',
      severity: 'info',
      title: `Upcoming irrigation on ${spec.name}`,
      message: `Next simulated cycle is scheduled for ${createdPlots[0]?.name ?? 'Primary Plot'} (${spec.irrigationMethod}).`,
      isRead: false,
    });
  }

  // 4. Multilingual Knowledge Center Articles
  const articleCount = await KnowledgeArticle.countDocuments();
  if (articleCount === 0) {
    await KnowledgeArticle.insertMany([
      {
        authorId: expert._id,
        authorName: expert.name,
        title: 'Drip Irrigation Water Balance for Saurashtra Groundnut',
        summary: 'How switching from flood to drip irrigation affects moisture stability, power bills, and root-zone aeration in black cotton soils.',
        content:
          'Black cotton soils (Vertisols) retain moisture strongly when wetted slowly. Drip irrigation delivers water near 90% application efficiency compared to ~50% in flood furrows, reducing waterlogging risk during pod development.\n\nSchedule irrigation based on root-zone moisture trends rather than fixed calendar intervals. Pause cycles before forecast rainfall events of 15 mm or more.\n\nNote: This article is educational reference content. Always consult local KVK specialists for field-specific schedules.',
        category: 'irrigation',
        language: 'en',
        tags: ['drip', 'groundnut', 'saurashtra', 'water-balance'],
        cropNames: ['Groundnut'],
        published: true,
      },
      {
        authorId: expert._id,
        authorName: expert.name,
        title: 'Managing Heat Stress in Cotton and Cumin',
        summary: 'Practical agronomic practices for buffering high-temperature anomalies using mulching, soil moisture monitoring, and timing.',
        content:
          'When air temperatures exceed a crop’s optimal band by more than 5°C, evapotranspiration accelerates and floral drop increases. Organic mulch lowers peak soil temperatures and slows evaporative loss.\n\nPair digital-twin simulations with certified field inspections before making any irrigation or amendment decisions.',
        category: 'sustainable_farming',
        language: 'en',
        tags: ['heat-stress', 'cotton', 'cumin'],
        cropNames: ['Cotton', 'Cumin'],
        published: true,
      },
      {
        authorId: expert._id,
        authorName: expert.name,
        title: 'खरीफ फसलों में मिट्टी की नमी और सिंचाई प्रबंधन',
        summary: 'मिट्टी की नमी सेंसर डेटा का उपयोग करके पानी की बचत और संतुलित फसल वृद्धि के बुनियादी सिद्धांत।',
        content:
          'ड्रिप और स्प्रिंकलर सिंचाई पारंपरिक बाढ़ सिंचाई की तुलना में पानी की खपत को काफी कम कर सकती है। वर्षा पूर्वानुमान को ध्यान में रखकर सिंचाई का समय तय करें और अत्यधिक जलभराव से बचें।\n\nयह केवल शैक्षणिक जानकारी है; किसी भी उर्वरक या कीटनाशक के उपयोग से पहले कृषि विज्ञान केंद्र से परामर्श लें।',
        category: 'irrigation',
        language: 'hi',
        tags: ['सिंचाई', 'नमी', 'खरीफ'],
        cropNames: ['Groundnut', 'Cotton'],
        published: true,
      },
      {
        authorId: expert._id,
        authorName: expert.name,
        title: 'મગફળી અને જીરા માટે ટપક સિંચાઈ અને બજેટ આયોજન',
        summary: 'ગુજરાતના ખેડૂતો માટે સિમ્યુલેટેડ ડેટા દ્વારા પાણી બચત અને ખર્ચ નિયંત્રણની માર્ગદર્શિકા.',
        content:
          'કાળી અને રેતાળ લોમ જમીનમાં ભેજ જાળવવા માટે ટપક સિંચાઈ અસરકારક પદ્ધતિ છે. સિઝન શરૂ કરતાં પહેલાં બીજ, ખાતર અને મજૂરીના ખર્ચનું બજેટ બનાવવાથી નફાકારકતા સ્પષ્ટ રહે છે.\n\nઆ માહિતી શૈક્ષણિક હેતુ માટે છે. વાસ્તવિક ખેતી નિર્ણય લેતા પહેલાં સ્થાનિક કૃષિ નિષ્ણાતની સલાહ લો.',
        category: 'budgeting',
        language: 'gu',
        tags: ['મગફળી', 'જીરું', 'બજેટ'],
        cropNames: ['Groundnut', 'Cumin'],
        published: true,
      },
    ]);
  }

  logger.info('FarmTwin Gujarat demo seed completed.');
}

// Allow direct CLI execution via `npm run seed`
if (require.main === module) {
  connectDatabase()
    .then(() => runDemoSeedIfEmpty())
    .then(() => disconnectDatabase())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
