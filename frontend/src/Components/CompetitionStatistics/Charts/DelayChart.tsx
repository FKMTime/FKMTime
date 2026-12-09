import { useAtomValue } from "jotai";
import { ImageDown } from "lucide-react";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { Button } from "@/Components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/Components/ui/card";
import {
    ChartConfig,
    ChartContainer,
    ChartTooltip,
    ChartTooltipContent,
} from "@/Components/ui/chart";
import { useToast } from "@/hooks/useToast";
import { competitionAtom } from "@/lib/atoms";
import { saveBlob } from "@/lib/download";
import { RoundStatisticsByDay } from "@/lib/interfaces";

import { delayAxisTicks } from "./delayAxisTicks";
import {
    DELAY_IMAGE_HEIGHT,
    DELAY_IMAGE_WIDTH,
    delayChartSvg,
    svgToPng,
} from "./delayChartImage";

const DESCRIPTION =
    "Scheduled start time and time of the first solve are compared";

const chartConfig = {
    delayInMinutes: {
        label: "Delay",
        color: "hsl(var(--chart-1))",
    },
} satisfies ChartConfig;

interface DelayChartData {
    data: RoundStatisticsByDay;
}

const DelayChart = ({ data }: DelayChartData) => {
    const competition = useAtomValue(competitionAtom);
    const { toast } = useToast();
    const [longestTick, setLongestTick] = useState("");
    const [isSaving, setIsSaving] = useState(false);
    const title = `Delay for ${new Date(data.date).toLocaleDateString()}`;

    const tickFormatter = (val: number) => {
        const formattedTick = `${val} min`;
        if (longestTick.length < formattedTick.length) {
            setLongestTick(formattedTick);
        }
        return formattedTick;
    };

    const getYAxisTickLen = () => {
        const charWidth = 8;
        return longestTick.length * charWidth;
    };

    const yTicks = useMemo(
        () =>
            delayAxisTicks(data.roundsStatistics.map((r) => r.delayInMinutes)),
        [data]
    );

    const saveImage = async () => {
        setIsSaving(true);
        try {
            const svg = delayChartSvg({
                title,
                subtitle: competition?.name
                    ? `${competition.name} · ${DESCRIPTION}`
                    : DESCRIPTION,
                rounds: data.roundsStatistics,
            });
            const png = await svgToPng(
                svg,
                DELAY_IMAGE_WIDTH,
                DELAY_IMAGE_HEIGHT
            );
            const day = new Date(data.date).toISOString().slice(0, 10);
            saveBlob(png, `delay-${day}.png`);
        } catch (error) {
            toast({
                title: "Could not save the image",
                description: error instanceof Error ? error.message : undefined,
                variant: "destructive",
            });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <Card>
            <CardHeader className="flex-row items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                    <CardTitle>{title}</CardTitle>
                    <CardDescription>{DESCRIPTION}</CardDescription>
                </div>
                <Button
                    variant="outline"
                    size="sm"
                    onClick={saveImage}
                    disabled={isSaving}
                >
                    <ImageDown />
                    Save image
                </Button>
            </CardHeader>
            <CardContent>
                <ChartContainer config={chartConfig}>
                    <LineChart
                        accessibilityLayer
                        data={data.roundsStatistics}
                        height={200}
                        margin={{
                            left: 12,
                            right: 12,
                            top: 10,
                            bottom: 10,
                        }}
                    >
                        <CartesianGrid vertical={false} />
                        <YAxis
                            axisLine={false}
                            tickLine={false}
                            tickMargin={8}
                            domain={[yTicks[0], yTicks[yTicks.length - 1]]}
                            tickFormatter={tickFormatter}
                            width={getYAxisTickLen()}
                            ticks={yTicks}
                        />
                        <XAxis
                            dataKey="roundName"
                            tickLine={false}
                            axisLine={false}
                        />
                        <ChartTooltip
                            cursor={false}
                            content={<ChartTooltipContent hideLabel />}
                        />
                        <Line
                            dataKey="delayInMinutes"
                            type="natural"
                            strokeWidth={2}
                            dot={false}
                        />
                    </LineChart>
                </ChartContainer>
            </CardContent>
        </Card>
    );
};

export default DelayChart;
