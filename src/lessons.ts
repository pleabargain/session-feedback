// Lessons: their shape, the checks on edited material, and the course every
// new installation starts with. Instructors change the material in the app.

export interface Question { id: string; q: string; options: string[]; right: number; why: string; }
export interface Lesson { id: string; title: string; body: string; quiz: Question[]; ask: string; }
export interface Course { version: number; lessons: Lesson[]; }

const str = (x: unknown, max: number, min = 1) => {
  if (typeof x !== 'string') throw new Error('not text');
  const t = x.trim();
  if (t.length < min || t.length > max) throw new Error('bad length');
  return t;
};
const list = (x: unknown, max: number): unknown[] => {
  if (!Array.isArray(x) || x.length > max) throw new Error('bad list');
  return x;
};

/** Checks edited lessons. Returns null if anything is missing or too long. */
export function clean(raw: unknown): Lesson[] | null {
  const ids = new Set<string>();
  const id = (x: unknown) => {
    if (typeof x !== 'string' || !/^[a-z0-9]{1,16}$/.test(x) || ids.has(x)) throw new Error('bad id');
    ids.add(x);
    return x;
  };
  try {
    return list(raw, 40).map(r => {
      const l = r as Lesson;
      return {
        id: id(l.id), title: str(l.title, 120), body: str(l.body, 6000), ask: str(l.ask, 190, 0),
        quiz: list(l.quiz, 10).map(s => {
          const q = s as Question, options = list(q.options, 6).map(o => str(o, 200));
          if (options.length < 2 || !Number.isInteger(q.right) || q.right < 0 || q.right >= options.length) throw new Error('bad question');
          return { id: id(q.id), q: str(q.q, 300), options, right: q.right, why: str(q.why, 500, 0) };
        }),
      };
    });
  } catch { return null; }
}

export const STARTER: Lesson[] = [
  {
    id: 'profit', title: 'Profit comes first',
    body: `Sales are the money that comes in. **Profit is what is left after every cost is paid.** Only profit can pay you, cover a bad month or help you grow.

A shop sells $10,000 in a month. Its costs are $9,200.

- Sales: $10,000
- Costs: $9,200
- **Profit: $800**, or 8 cents from every dollar

A busy shop can still lose money. So before each decision, ask one question: what will this do to my profit?`,
    quiz: [
      { id: 'profit1', q: 'A café sells $6,000 in a month and its costs are $5,400. What is its profit?', options: ['$6,000', '$600', '$5,400', '$11,400'], right: 1, why: 'Profit is sales minus costs: $6,000 − $5,400 = $600.' },
      { id: 'profit2', q: 'Which business is healthier?', options: ['Sales of $20,000 and costs of $20,500', 'Sales of $8,000 and costs of $6,500'], right: 1, why: 'The smaller one keeps $1,500. The bigger one loses $500, even though it sells more.' }],
    ask: 'What was your profit last month? If you are not sure, what would you need to find out?',
  },
  {
    id: 'cost', title: 'Know what each sale costs',
    body: `You can't protect profit on a sale until you know what that sale costs you.

A maker sells a candle for $20.

- Wax, wick and jar: $7
- Box and label: $2
- Card fee and delivery: $3
- **Cost of the sale: $12**

**That leaves $8.** This $8 is not all profit yet. It must first help to pay rent, phone and wages. What remains after those is profit.

Small costs are easy to forget: packaging, card fees, delivery, waste and your own time.`,
    quiz: [
      { id: 'cost1', q: 'You sell a cake for $30. Ingredients cost $11, the box $1 and delivery $4. How much is left from the sale?', options: ['$19', '$18', '$14', '$30'], right: 2, why: 'The sale costs $11 + $1 + $4 = $16, and $30 − $16 = $14.' },
      { id: 'cost2', q: 'What must the money left from each sale pay for before it becomes profit?', options: ['Nothing, it is already profit', 'Running costs such as rent and wages', 'Only next month’s advertising'], right: 1, why: 'Rent, wages and other running costs come out first. Profit is what remains.' }],
    ask: 'Pick your best seller. What does one sale really cost you, including the small things?',
  },
  {
    id: 'price', title: 'Set prices that leave a profit',
    body: `Copying a competitor's price is risky, because you don't know their costs. Start from your own cost and the profit you need.

Two words are easy to mix up:

- **Markup** is what you add to the cost.
- **Margin** is the share of the price that you keep.

Something costs you $50 and you add 50%. The price is $75 and you keep $25. That is a 50% markup, but only a **33% margin**.

To keep a chosen margin, divide the cost by what is left. For a 40% margin: $50 ÷ 0.60 = **$83.33**.

If customers won't pay the price that leaves a profit, change the cost or the product. Don't quietly give up the profit.`,
    quiz: [
      { id: 'price1', q: 'An item costs you $60 and you sell it for $100. What is your margin?', options: ['60%', '40%', '67%'], right: 1, why: 'You keep $40 of the $100 price, so the margin is 40%. The markup is about 67%.' },
      { id: 'price2', q: 'An item costs you $30 and you want a 50% margin. What price do you need?', options: ['$45', '$50', '$60'], right: 2, why: '$30 ÷ 0.50 = $60. At $45 you would add 50% but keep only a third of the price.' }],
    ask: 'Which of your prices have you not checked against your costs in the last year?',
  },
  {
    id: 'discount', title: 'What a discount really costs',
    body: `A discount comes straight out of profit, because your costs stay the same.

You sell something for $100. It costs you $70, so you keep $30.

- Give 10% off and the price is $90
- The cost is still $70
- **You now keep $20, not $30**

A 10% discount took away a third of what you keep. You must now sell **half as many again** just to get back to where you were: 15 sales instead of 10.

Before you cut a price, offer something that costs you little, such as faster service or a small extra.`,
    quiz: [
      { id: 'disc1', q: 'You sell at $50 with a cost of $40. You give $5 off. What happens to the money you keep?', options: ['It falls by 10%', 'It falls by half', 'It stays the same'], right: 1, why: 'You kept $10 and now keep $5. A 10% discount cut it in half.' },
      { id: 'disc2', q: 'At $100 you keep $30 a sale and make 10 sales. At $90 you keep $20. How many sales bring in the same $300?', options: ['11', '12', '15'], right: 2, why: '$300 ÷ $20 = 15 sales. That is 5 more sales for the same money.' }],
    ask: 'When did you last give a discount? What could you have offered instead?',
  },
  {
    id: 'breakeven', title: 'Find your break-even point',
    body: `Some costs arrive even if you sell nothing: rent, insurance, phone, wages. These are **fixed costs**.

Your break-even point is the number of sales that just covers them.

**Fixed costs ÷ money left from each sale = break-even sales**

The candle maker has $4,000 of fixed costs a month and keeps $8 a candle.

- $4,000 ÷ $8 = **500 candles to break even**

Breaking even means no loss, but also no profit. So put profit in the sum from the start. To make $1,000:

- $5,000 ÷ $8 = **625 candles**

Your real target is 625, not 500.`,
    quiz: [
      { id: 'even1', q: 'Fixed costs are $3,000 a month and you keep $15 from each sale. How many sales do you need to break even?', options: ['150', '200', '300'], right: 1, why: '$3,000 ÷ $15 = 200 sales.' },
      { id: 'even2', q: 'The same business wants $1,500 profit a month. How many sales does it need?', options: ['200', '250', '300'], right: 2, why: '($3,000 + $1,500) ÷ $15 = 300 sales. Treat profit as part of the target.' }],
    ask: 'How many sales do you need each month to reach the profit you want, not just to break even?',
  },
  {
    id: 'cash', title: 'Turn profit into cash',
    body: `A profitable business can still run out of money, because cash and profit arrive at different times.

You win a $6,000 job. You pay suppliers $4,000 today, and the customer pays in 60 days.

- **Profit on the job: $2,000**
- **Your bank balance until they pay: $4,000 lower**

To protect both:

- Ask for a deposit before you start
- Send the invoice the same day
- Agree the payment date in writing
- Follow up as soon as a payment is late

An invoice that is never paid turns a profit into a loss. Collecting money is part of making a profit.`,
    quiz: [
      { id: 'cash1', q: 'A job earns $2,000 profit, but the customer pays in 60 days and you pay suppliers today. What is the main risk?', options: ['You run short of cash while you wait', 'The job makes no profit', 'There is no risk'], right: 0, why: 'The profit is real, but you can’t pay bills with it until the customer pays.' },
      { id: 'cash2', q: 'Which step helps your cash the soonest?', options: ['Sending invoices once a month', 'Taking a deposit before you start', 'Giving customers more time to pay'], right: 1, why: 'A deposit brings money in before you spend your own.' }],
    ask: 'Who owes you money today, and when will you contact them?',
  },
  {
    id: 'payself', title: 'Pay yourself and set money aside',
    body: `Your own work is a cost. If you leave it out, the profit you see is not real.

A business shows $3,000 a month before the owner is paid. Fair pay for the owner's work is $2,500.

- **True profit: $500**

Make it a habit. Each time money comes in, move part of it straight away into separate accounts:

- **Profit:** start small, even 1% to 5%
- **Your pay:** a regular amount
- **Tax:** the share your accountant suggests
- **Running costs:** what is left

Taking profit out first makes you run the business on the rest. Tax rules differ by country, so check the amounts with an accountant.`,
    quiz: [
      { id: 'pay1', q: 'A business earns $4,000 a month before the owner is paid. Fair pay for the owner is $3,200. What is the true profit?', options: ['$4,000', '$3,200', '$800'], right: 2, why: '$4,000 − $3,200 = $800. The owner’s work is a cost like any other.' },
      { id: 'pay2', q: 'When is the best time to set profit aside?', options: ['At the end of the year, if any is left', 'Each time money comes in', 'Only after a very good month'], right: 1, why: 'Money that waits in the main account tends to get spent. Move it first, even if the amount is small.' }],
    ask: 'What fixed amount could you start setting aside as profit this week?',
  },
  {
    id: 'grow', title: 'Grow profit, then check it every month',
    body: `Growth helps only if it adds profit. Test each new cost before you agree to it.

You want to hire help for $1,500 a month. You keep 30 cents of every dollar you sell.

- $1,500 ÷ 0.30 = **$5,000 of extra sales a month, just to cover the cost**

If that isn't realistic, wait or find a cheaper way.

Then take 15 minutes on the same day each month:

- What did I sell, and what did it cost?
- **What was my profit, and is it up or down?**
- Which product or customer earned the most profit?
- What one thing will I change?

Do more of what earns profit. Fix the price of what doesn't, or stop selling it.`,
    quiz: [
      { id: 'grow1', q: 'You keep 25 cents of every dollar you sell. A new advert costs $500. How much extra must it sell to pay for itself?', options: ['$500', '$1,000', '$2,000'], right: 2, why: '$500 ÷ 0.25 = $2,000. Anything below that lowers your profit.' },
      { id: 'grow2', q: 'Product A sells $5,000 and earns $400 profit. Product B sells $2,000 and earns $700 profit. Which should you push first?', options: ['Product A, because it sells more', 'Product B, because it earns more profit'], right: 1, why: 'B earns more profit from fewer sales. Then look at whether A’s price or cost can be fixed.' }],
    ask: 'What day each month will you check your profit, and what will you look at first?',
  },
];
