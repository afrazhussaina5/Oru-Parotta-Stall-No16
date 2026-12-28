import { razorpayWebhookRequest } from "../server/http.js";
import { Problem } from "../server/orders.js";

export default {
  async fetch(request: Request) {
    try {
      if (request.method !== "POST")
        return Response.json(
          { error: "Expected a POST request." },
          { status: 405 },
        );
      const result = await razorpayWebhookRequest(
        await request.text(),
        request.headers.get("x-razorpay-signature") || "",
      );
      return Response.json(result);
    } catch (error) {
      const status = error instanceof Problem ? error.status : 500;
      if (status === 500) console.error("LIVE PAROTTA Razorpay webhook Error");
      return Response.json(
        { error: error instanceof Error ? error.message : "Webhook failed." },
        { status },
      );
    }
  },
};
