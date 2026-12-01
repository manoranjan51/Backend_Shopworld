const createRateLimiter = ({limit, windowMs, message}) => {
  const requests = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    const recent = (requests.get(key) || []).filter((timestamp) => now - timestamp < windowMs);

    if (recent.length >= limit) {
      requests.set(key, recent);
      return res.status(429).json({message});
    }

    recent.push(now);
    requests.set(key, recent);

    if (requests.size > 10000) {
      for (const [ip, timestamps] of requests) {
        if (!timestamps.some((timestamp) => now - timestamp < windowMs)) requests.delete(ip);
      }
    }

    return next();
  };
};

module.exports = createRateLimiter;
