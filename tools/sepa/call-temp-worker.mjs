const url = 'https://sepa-probe-temp.arieltorres3175.workers.dev/';
const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
const body = await response.text();
console.log('Cloudflare Worker HTTP', response.status);
console.log(body.slice(0, 18000));
if (!response.ok) process.exitCode = 1;
