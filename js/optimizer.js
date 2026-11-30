/*
 * Bộ tối ưu chia đơn + lộ trình cho đội xe không đồng nhất
 * (Heterogeneous Fleet Capacitated Vehicle Routing Problem).
 *
 * Mục tiêu: tổng chi phí = Σ (chi phí cố định mỗi xe được dùng + đơn giá/km × km chạy) nhỏ nhất.
 * Ràng buộc: tải trọng (kg), thể tích (m³), số km tối đa/chuyến (tuỳ chọn), số lượng xe mỗi loại.
 *
 * Thuật toán:
 *   1. Khởi tạo bằng Clarke-Wright Savings (có nhiễu ngẫu nhiên → nhiều điểm xuất phát).
 *   2. Cải thiện bằng tìm kiếm cục bộ: 2-opt trong tuyến, chuyển điểm (relocate), đổi điểm (swap) giữa tuyến.
 *   3. Mỗi tuyến được gán loại xe rẻ nhất còn trống mà chở vừa.
 *   Giữ lời giải tốt nhất trong giới hạn thời gian.
 *
 * Dùng được trong trình duyệt (window.VRP), Web Worker (self.VRP) và Node (module.exports).
 */
(function (root) {
  'use strict';

  const EARTH_R = 6371; // km

  function haversine(a, b) {
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  // Bộ sinh số ngẫu nhiên có seed để kết quả lặp lại được.
  function mulberry32(seed) {
    let t = seed >>> 0;
    return function () {
      t = (t + 0x6d2b79f5) >>> 0;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  function num(v, d) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  }

  /**
   * @param {object} input
   *   depot:   {lat, lng}
   *   orders:  [{id, name, lat, lng, weight, volume}]
   *   vehicles:[{id, name, capacityKg, capacityM3, fixedCost, costPerKm, count, maxKm}]
   *   options: {roadFactor=1.3, returnToDepot=true, timeLimitMs=1500, seed=1}
   */
  function solve(input) {
    const opt = Object.assign(
      { roadFactor: 1.3, returnToDepot: true, timeLimitMs: 1500, seed: 1 },
      input.options || {}
    );
    const depot = input.depot;
    const orders = (input.orders || []).map((o) => ({
      ...o,
      weight: Math.max(0, num(o.weight, 0)),
      volume: Math.max(0, num(o.volume, 0)),
    }));
    const types = (input.vehicles || [])
      .map((v) => ({
        ...v,
        capacityKg: num(v.capacityKg, Infinity) || Infinity,
        capacityM3: num(v.capacityM3, Infinity) || Infinity,
        fixedCost: num(v.fixedCost, 0),
        costPerKm: num(v.costPerKm, 0),
        // Ô số xe để trống = không giới hạn
        count: v.count === '' || v.count == null ? 9999 : Math.max(0, Math.floor(num(v.count, 1))),
        maxKm: num(v.maxKm, 0) > 0 ? num(v.maxKm, 0) : Infinity,
      }))
      .filter((v) => v.count > 0);

    const warnings = [];
    if (!depot) return { ok: false, error: 'Chưa đặt vị trí kho.' };
    if (!types.length) return { ok: false, error: 'Chưa có xe nào (số lượng > 0).' };
    if (!orders.length) return { ok: false, error: 'Chưa có đơn hàng nào.' };

    const n = orders.length;
    // Ma trận khoảng cách, chỉ số 0 = kho, i+1 = đơn i
    const pts = [depot, ...orders];
    const D = [];
    for (let i = 0; i <= n; i++) {
      D.push(new Float64Array(n + 1));
      for (let j = 0; j <= n; j++) D[i][j] = i === j ? 0 : haversine(pts[i], pts[j]) * opt.roadFactor;
    }
    const W = orders.map((o) => o.weight);
    const V = orders.map((o) => o.volume);

    // Đơn không xe nào chở nổi
    const unservable = [];
    const active = [];
    for (let i = 0; i < n; i++) {
      const fits = types.some(
        (t) =>
          W[i] <= t.capacityKg + 1e-9 &&
          V[i] <= t.capacityM3 + 1e-9 &&
          routeDist([i]) <= t.maxKm + 1e-9
      );
      if (fits) active.push(i);
      else unservable.push(i);
    }
    if (unservable.length) {
      warnings.push(
        'Không xe nào chở được: ' +
          unservable.map((i) => orders[i].name || orders[i].id).join(', ') +
          ' (vượt tải trọng/thể tích/km tối đa). Hãy tách đơn hoặc thêm xe lớn hơn.'
      );
    }

    function routeDist(r) {
      if (!r.length) return 0;
      let d = D[0][r[0] + 1];
      for (let k = 1; k < r.length; k++) d += D[r[k - 1] + 1][r[k] + 1];
      if (opt.returnToDepot) d += D[r[r.length - 1] + 1][0];
      return d;
    }
    function routeLoad(r) {
      let w = 0, v = 0;
      for (const i of r) { w += W[i]; v += V[i]; }
      return { w, v };
    }
    function fitsType(t, load, dist) {
      return load.w <= t.capacityKg + 1e-9 && load.v <= t.capacityM3 + 1e-9 && dist <= t.maxKm + 1e-9;
    }
    // Chi phí tuyến với loại xe rẻ nhất chở vừa (bỏ qua giới hạn số lượng)
    function bestTypeCost(r) {
      const load = routeLoad(r);
      const dist = routeDist(r);
      let best = Infinity;
      for (const t of types) {
        if (fitsType(t, load, dist)) {
          const c = t.fixedCost + t.costPerKm * dist;
          if (c < best) best = c;
        }
      }
      return best;
    }

    // Gán loại xe cho các tuyến, tôn trọng số lượng xe mỗi loại.
    // Tuyến khó (ít loại xe vừa, tải lớn) được gán trước.
    const BIG = 1e12;
    function assign(routes) {
      const left = types.map((t) => t.count);
      const info = routes.map((r, idx) => {
        const load = routeLoad(r);
        const dist = routeDist(r);
        const options = [];
        types.forEach((t, ti) => {
          if (fitsType(t, load, dist)) options.push({ ti, cost: t.fixedCost + t.costPerKm * dist });
        });
        options.sort((a, b) => a.cost - b.cost);
        return { idx, load, dist, options };
      });
      info.sort((a, b) => a.options.length - b.options.length || b.load.w - a.load.w);
      let total = 0;
      let unassigned = 0;
      const typeOf = new Array(routes.length).fill(-1);
      for (const it of info) {
        const o = it.options.find((x) => left[x.ti] > 0);
        if (o) {
          left[o.ti]--;
          typeOf[it.idx] = o.ti;
          total += o.cost;
        } else {
          unassigned++;
          total += BIG;
        }
      }
      return { total, typeOf, unassigned };
    }

    // ---------- 1. Clarke-Wright Savings ----------
    const maxKg = Math.max(...types.map((t) => t.capacityKg));
    const maxM3 = Math.max(...types.map((t) => t.capacityM3));

    function savingsConstruct(rand, lambda, noise) {
      const routeOf = new Array(n).fill(-1);
      const routes = [];
      for (const i of active) {
        routeOf[i] = routes.length;
        routes.push([i]);
      }
      const list = [];
      for (let a = 0; a < active.length; a++) {
        for (let b = a + 1; b < active.length; b++) {
          const i = active[a], j = active[b];
          let s = D[0][i + 1] + D[0][j + 1] - lambda * D[i + 1][j + 1];
          if (noise) s *= 1 + (rand() - 0.5) * noise;
          list.push([s, i, j]);
        }
      }
      list.sort((x, y) => y[0] - x[0]);
      for (const [s, i, j] of list) {
        if (s <= 0) break;
        const ri = routeOf[i], rj = routeOf[j];
        if (ri === rj || ri < 0 || rj < 0) continue;
        const A = routes[ri], B = routes[rj];
        const iEnd = A[A.length - 1] === i, iStart = A[0] === i;
        const jEnd = B[B.length - 1] === j, jStart = B[0] === j;
        let merged = null;
        if (iEnd && jStart) merged = A.concat(B);
        else if (jEnd && iStart) merged = B.concat(A);
        else if (iEnd && jEnd) merged = A.concat(B.slice().reverse());
        else if (iStart && jStart) merged = A.slice().reverse().concat(B);
        if (!merged) continue;
        const load = routeLoad(merged);
        if (load.w > maxKg + 1e-9 || load.v > maxM3 + 1e-9) continue;
        // Chỉ gộp nếu thực sự rẻ hơn với loại xe phù hợp
        const cm = bestTypeCost(merged);
        if (!(cm < bestTypeCost(A) + bestTypeCost(B) + 1e-9)) continue;
        routes[ri] = merged;
        routes[rj] = [];
        for (const k of merged) routeOf[k] = ri;
      }
      return routes.filter((r) => r.length);
    }

    // ---------- 2. Tìm kiếm cục bộ ----------
    function twoOpt(r) {
      if (r.length < 3) return r;
      let improved = true;
      let best = r.slice();
      let bestD = routeDist(best);
      while (improved) {
        improved = false;
        for (let a = 0; a < best.length - 1; a++) {
          for (let b = a + 1; b < best.length; b++) {
            const cand = best.slice(0, a).concat(best.slice(a, b + 1).reverse(), best.slice(b + 1));
            const d = routeDist(cand);
            if (d < bestD - 1e-9) {
              best = cand;
              bestD = d;
              improved = true;
            }
          }
        }
      }
      return best;
    }

    function localSearch(routes, deadline) {
      routes = routes.map(twoOpt);
      let cur = assign(routes).total;
      let improved = true;
      while (improved && Date.now() < deadline) {
        improved = false;
        // Relocate: chuyển 1 điểm sang vị trí khác (cùng tuyến, tuyến khác, hoặc tuyến mới)
        outer: for (let ra = 0; ra < routes.length; ra++) {
          for (let pa = 0; pa < routes[ra].length; pa++) {
            const node = routes[ra][pa];
            const without = routes[ra].slice(0, pa).concat(routes[ra].slice(pa + 1));
            for (let rb = 0; rb <= routes.length; rb++) {
              const target = rb === routes.length ? [] : rb === ra ? without : routes[rb];
              if (rb === routes.length && routes[ra].length === 1) continue;
              for (let pb = 0; pb <= target.length; pb++) {
                if (rb === ra && pb === pa) continue;
                const ins = target.slice(0, pb).concat([node], target.slice(pb));
                const next = routes.slice();
                if (rb === ra) next[ra] = ins;
                else {
                  next[ra] = without;
                  if (rb === routes.length) next.push(ins);
                  else next[rb] = ins;
                }
                const cleaned = next.filter((r) => r.length);
                const c = assign(cleaned).total;
                if (c < cur - 1e-6) {
                  routes = cleaned;
                  cur = c;
                  improved = true;
                  break outer;
                }
              }
            }
            if (Date.now() > deadline) break outer;
          }
        }
        if (improved) continue;
        // Swap: đổi 2 điểm giữa 2 tuyến
        outer2: for (let ra = 0; ra < routes.length; ra++) {
          for (let rb = ra + 1; rb < routes.length; rb++) {
            for (let pa = 0; pa < routes[ra].length; pa++) {
              for (let pb = 0; pb < routes[rb].length; pb++) {
                const A = routes[ra].slice(), B = routes[rb].slice();
                const t = A[pa]; A[pa] = B[pb]; B[pb] = t;
                const next = routes.slice();
                next[ra] = twoOpt(A);
                next[rb] = twoOpt(B);
                const c = assign(next).total;
                if (c < cur - 1e-6) {
                  routes = next;
                  cur = c;
                  improved = true;
                  break outer2;
                }
              }
            }
            if (Date.now() > deadline) break outer2;
          }
        }
        if (improved) routes = routes.map(twoOpt), (cur = assign(routes).total);
      }
      return { routes, cost: cur };
    }

    // ---------- 3. Đa khởi tạo ----------
    const start = Date.now();
    const deadline = start + opt.timeLimitMs;
    const rand = mulberry32(opt.seed);
    let best = null;
    let iter = 0;
    if (active.length) {
      do {
        const lambda = iter === 0 ? 1 : 0.6 + rand() * 0.9;
        const noise = iter === 0 ? 0 : 0.3;
        const init = savingsConstruct(rand, lambda, noise);
        const res = localSearch(init, deadline);
        if (!best || res.cost < best.cost) best = res;
        iter++;
      } while (Date.now() < deadline && iter < 100000);
    } else {
      best = { routes: [], cost: 0 };
    }

    // ---------- Kết quả ----------
    const a = assign(best.routes);
    const outRoutes = best.routes.map((r, idx) => {
      const ti = a.typeOf[idx];
      const t = ti >= 0 ? types[ti] : null;
      const load = routeLoad(r);
      const dist = routeDist(r);
      return {
        vehicleTypeId: t ? t.id : null,
        vehicleName: t ? t.name : '(thiếu xe)',
        stops: r.map((i) => orders[i].id),
        distanceKm: dist,
        loadKg: load.w,
        loadM3: load.v,
        utilKg: t && Number.isFinite(t.capacityKg) ? load.w / t.capacityKg : null,
        utilM3: t && Number.isFinite(t.capacityM3) ? load.v / t.capacityM3 : null,
        fixedCost: t ? t.fixedCost : 0,
        distanceCost: t ? t.costPerKm * dist : 0,
        cost: t ? t.fixedCost + t.costPerKm * dist : 0,
        assigned: !!t,
      };
    });
    const total = outRoutes.reduce((s, r) => s + r.cost, 0);
    if (a.unassigned) {
      warnings.push(
        `Thiếu xe: còn ${a.unassigned} chuyến chưa có xe. Hãy tăng số lượng xe hoặc thêm loại xe.`
      );
    }

    // Mốc so sánh: mỗi đơn chạy một chuyến riêng bằng xe rẻ nhất chở vừa (bỏ qua số lượng xe)
    let naive = 0;
    for (const i of active) naive += bestTypeCost([i]);

    return {
      ok: true,
      routes: outRoutes.sort((x, y) => y.cost - x.cost),
      totalCost: total,
      totalKm: outRoutes.reduce((s, r) => s + r.distanceKm, 0),
      naiveCost: naive,
      unservable: unservable.map((i) => orders[i].id),
      unassignedRoutes: a.unassigned,
      warnings,
      iterations: iter,
      elapsedMs: Date.now() - start,
    };
  }

  const VRP = { solve, haversine };
  if (typeof module !== 'undefined' && module.exports) module.exports = VRP;
  else root.VRP = VRP;
})(typeof self !== 'undefined' ? self : this);
