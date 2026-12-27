/* Type declaration for Vite's `?worker` imports (no vite-env.d.ts in this project). */
declare module "*?worker" {
  const WorkerFactory: new () => Worker;
  export default WorkerFactory;
}
