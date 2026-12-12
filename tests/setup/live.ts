// Live tests use the real keys from .env.local (or the environment) and never fakes.
import { config } from "dotenv";

process.env.LIVE_TESTS = "1";
config({ path: ".env.local", quiet: true });
delete process.env.E2E_FAKES;
delete process.env.GRADER;
