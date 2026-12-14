import winston from "winston";

const customLevels = {
  levels: {
    trace: 5,
    debug: 4,
    info: 3,
    warn: 2,
    error: 1,
    fatal: 0,
  },
  colors: {
    trace: "white",
    debug: "green",
    info: "green",
    warn: "yellow",
    error: "red",
    fatal: "red",
  },
};

const formatter = winston.format.combine(
  winston.format.colorize(),
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.splat(),
  winston.format.printf((info: { [x: string]: any; timestamp?: any; level: any; message: any; }) => {
    const { timestamp, level, message, ...meta } = info;

    return `${timestamp} [${level}]: ${message} ${
      Object.keys(meta).length ? JSON.stringify(meta, null, 2) : ""
    }`;
  })
);

function isDevEnvironment() {
  return process.env.NODE_ENV !== "production";
}

export class Logger {
  constructor(
    private logger = winston.createLogger({
      level: isDevEnvironment() ? "trace" : "error",
      levels: customLevels.levels,
      transports: [
        isDevEnvironment()
          ? new winston.transports.Console({
              format: formatter,
            })
          : new winston.transports.File({
              filename: "logs/error.log",
              level: "error",
            }),
      ],
    })
  ) {
    winston.addColors(customLevels.colors);
  }

  trace(msg: string, meta?: unknown) {
    this.logger.log("trace", msg, meta);
  }

  debug(msg: string, meta?: unknown) {
    this.logger.debug(msg, meta);
  }

  info(msg: string, meta?: unknown) {
    this.logger.info(msg, meta);
  }

  warn(msg: string, meta?: unknown) {
    this.logger.warn(msg, meta);
  }

  error(msg: string, meta?: unknown) {
    this.logger.error(msg, meta);
  }

  fatal(msg: string, meta?: unknown) {
    this.logger.log("fatal", msg, meta);
  }
}

export const logger = new Logger();
