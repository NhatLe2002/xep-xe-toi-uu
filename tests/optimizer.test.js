// Chạy: node tests/optimizer.test.js
const assert = require('assert');
const VRP = require('../js/optimizer.js');

function rnd(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// 1. Ví dụ nhỏ: 2 cụm đơn ở 2 hướng → nên dùng 2 chuyến
{
  const depot = { lat: 10.80, lng: 106.66 };
  const orders = [
    { id: 'a', lat: 10.85, lng: 106.66, weight: 300, volume: 1 },
    { id: 'b', lat: 10.86, lng: 106.67, weight: 300, volume: 1 },
    { id: 'c', lat: 10.75, lng: 106.66, weight: 300, volume: 1 },
    { id: 'd', lat: 10.74, lng: 106.65, weight: 300, volume: 1 },
  ];
  const vehicles = [{ id: 'v1', name: 'Xe 1T', capacityKg: 1000, capacityM3: 5, fixedCost: 300000, costPerKm: 8000, count: 5 }];
  const r = VRP.solve({ depot, orders, vehicles, options: { timeLimitMs: 300 } });
  assert.ok(r.ok);
  assert.strictEqual(r.routes.length, 2, 'should use 2 trips');
  const served = r.routes.flatMap((x) => x.stops).sort();
  assert.deepStrictEqual(served, ['a', 'b', 'c', 'd']);
  r.routes.forEach((x) => assert.ok(x.loadKg <= 1000));
  console.log('test 1 ok:', r.routes.map((x) => x.stops.join('>')).join(' | '), Math.round(r.totalCost));
}

// 2. Đội xe hỗn hợp, số lượng giới hạn, 40 đơn ngẫu nhiên
{
  const g = rnd(42);
  const depot = { lat: 21.03, lng: 105.85 };
  const orders = Array.from({ length: 40 }, (_, i) => ({
    id: 'o' + i, lat: 21.03 + (g() - 0.5) * 0.3, lng: 105.85 + (g() - 0.5) * 0.3,
    weight: Math.round(50 + g() * 400), volume: +(0.2 + g() * 1.5).toFixed(2),
  }));
  const vehicles = [
    { id: 's', name: '1.5T', capacityKg: 1500, capacityM3: 8, fixedCost: 400000, costPerKm: 7000, count: 3 },
    { id: 'm', name: '3.5T', capacityKg: 3500, capacityM3: 16, fixedCost: 700000, costPerKm: 10000, count: 2 },
    { id: 'l', name: '8T', capacityKg: 8000, capacityM3: 35, fixedCost: 1200000, costPerKm: 14000, count: 1 },
  ];
  const r = VRP.solve({ depot, orders, vehicles, options: { timeLimitMs: 1500 } });
  assert.ok(r.ok);
  const served = r.routes.flatMap((x) => x.stops);
  assert.strictEqual(new Set(served).size, 40, 'every order served exactly once');
  assert.strictEqual(served.length, 40);
  const used = {};
  r.routes.forEach((x) => { used[x.vehicleTypeId] = (used[x.vehicleTypeId] || 0) + 1; assert.ok(x.assigned); });
  for (const v of vehicles) assert.ok((used[v.id] || 0) <= v.count, 'fleet count respected');
  r.routes.forEach((x) => {
    const t = vehicles.find((v) => v.id === x.vehicleTypeId);
    assert.ok(x.loadKg <= t.capacityKg && x.loadM3 <= t.capacityM3 + 1e-9);
  });
  assert.ok(r.totalCost < r.naiveCost);
  console.log(`test 2 ok: ${r.routes.length} trips, cost ${Math.round(r.totalCost)} vs naive ${Math.round(r.naiveCost)}, iters ${r.iterations}`, used);
}

// 3. Đơn quá tải → cảnh báo, không treo
{
  const r = VRP.solve({
    depot: { lat: 10, lng: 106 },
    orders: [{ id: 'x', name: 'Đơn nặng', lat: 10.1, lng: 106, weight: 9999, volume: 1 }, { id: 'y', lat: 10.05, lng: 106, weight: 10, volume: 0 }],
    vehicles: [{ id: 'v', name: 'nhỏ', capacityKg: 1000, capacityM3: 5, fixedCost: 1, costPerKm: 1, count: 1 }],
    options: { timeLimitMs: 100 },
  });
  assert.ok(r.ok);
  assert.deepStrictEqual(r.unservable, ['x']);
  assert.strictEqual(r.routes.length, 1);
  console.log('test 3 ok:', r.warnings[0]);
}
console.log('ALL TESTS PASSED');
