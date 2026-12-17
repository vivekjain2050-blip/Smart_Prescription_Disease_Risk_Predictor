const dotenv = require("dotenv");

// Load environment variables before importing modules that read process.env at load time
dotenv.config();

const express = require("express");
const cors = require("cors");
const connectDB = require("./config/db");
const { validateJwtConfig } = require("./config/jwtConfig");
const {
  securityHeaders,
  noSqlSanitizer,
  methodFilter,
} = require("./middleware/securityMiddleware");

const app = express();

// Disable Express fingerprint header
app.disable("x-powered-by");

// 1. HTTP Method Restriction
app.use(methodFilter);

// 2. OWASP Security Headers (Helmet-equivalent)
app.use(securityHeaders);

// 3. Hardened CORS Configuration
const allowedOrigin = process.env.CLIENT_URL || "http://localhost:3000";
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, curl, server-to-server) or matching origin
      if (!origin || origin === allowedOrigin) {
        callback(null, true);
      } else {
        callback(new Error("Blocked by CORS policy"));
      }
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
    maxAge: 86400, // Cache preflight requests for 24 hours
  }),
);

// 4. Request Body Size Limits (Mitigate DoS & Buffer Overflow)
app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: true, limit: "10kb" }));

// 5. NoSQL Injection Defense (Sanitize $, . operators)
app.use(noSqlSanitizer);

// Root health check endpoint
app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Backend is running",
  });
});

// App Routes
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/patients", require("./routes/patientRoutes"));
app.use("/api/dashboard", require("./routes/dashboardRoutes"));
app.use("/api/risk-assessments", require("./routes/riskAssessmentRoutes"));
app.use("/api/documents", require("./routes/documentRoutes"));

// 404 Handler (Generic message without reflecting req.originalUrl or query parameters)
app.use((req, res, next) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

// Global Centralized Error Handler (Fail-safe, no sensitive stack/error leakage)
app.use((err, req, res, next) => {
  // Handle JSON parse errors from invalid request bodies
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON payload received",
    });
  }

  // Handle CORS errors
  if (err.message === "Blocked by CORS policy") {
    return res.status(403).json({
      success: false,
      message: "CORS request rejected",
    });
  }

  // Log sanitized error metadata only (never raw error messages, stacks, or credentials)
  const errorName = err?.name || "ServerError";
  const errorCode = err?.code !== undefined ? ` (code: ${err.code})` : "";
  console.error(`[Unhandled Server Error] ${errorName}${errorCode}`);

  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

/**
 * Asynchronously initializes and starts the Express server in strict order:
 * 1. Validate JWT configuration
 * 2. Await successful MongoDB connection
 * 3. Start HTTP listener
 */
const startServer = async ({
  validateConfig = validateJwtConfig,
  dbConnect = connectDB,
} = {}) => {
  // Step 1: Validate security configuration before any database or network activity
  validateConfig();

  // Step 2: Await database connection; throws if connection fails
  await dbConnect();

  // Step 3: Start listening on configured port only after config and DB succeed
  const PORT = process.env.PORT || 5000;
  return app.listen(PORT, () => {
    console.log(
      `[Server] Node.js server running in ${process.env.NODE_ENV || "development"} mode on port ${PORT}`,
    );
  });
};

// Auto-start listener only when executed directly as entry point
if (require.main === module) {
  startServer().catch((err) => {
    const errorName = err?.name || "StartupError";
    const errorCode = err?.code !== undefined ? ` (code: ${err.code})` : "";
    console.error(
      `[Startup Failure] Server failed to start: ${errorName}${errorCode}`,
    );
    process.exit(1);
  });
}

module.exports = app;
module.exports.startServer = startServer;
