import { Router, type IRouter } from "express";
import healthRouter from "./health";
import rgtRouter from "./rgt";

const router: IRouter = Router();

router.use(healthRouter);
router.use(rgtRouter);

export default router;
