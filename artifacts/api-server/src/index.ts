import { Router, type IRouter } from "express";
import adminRouter from "./admin";
import bookingRouter from "./booking";
import healthRouter from "./health";

const router: IRouter = Router();

router.use(healthRouter);
router.use(bookingRouter);
router.use(adminRouter);

export default router;
