import type { CollectionEntry } from "astro:content";
import { Carousel, CarouselContent, CarouselItem, type CarouselApi } from "@/components/ui/carousel";
import InteractiveProductCard from "./InteractiveProductCard";
import React, { type SVGProps } from "react";
import { Button } from "../ui/button";

export function SolarAltArrowLeftLineDuotone(props: SVGProps<SVGSVGElement>) {
    return (<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {...props}><path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="m15 5l-6 7l6 7"></path></svg>);
}

export function SolarAltArrowRightLineDuotone(props: SVGProps<SVGSVGElement>) {
    return (<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {...props}><path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="m9 5l6 7l-6 7"></path></svg>);
}

export function FluentMdl2RadioBullet(props: SVGProps<SVGSVGElement>) {
    return (<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 2048" {...props}><path fill="currentColor" d="M1024 640q79 0 149 30t122 82t83 123t30 149q0 80-30 149t-82 122t-123 83t-149 30q-80 0-149-30t-122-82t-83-122t-30-150q0-79 30-149t82-122t122-83t150-30"></path></svg>);
}

export default function ProductCarousel({ products }: { products: CollectionEntry<"products">[] }) {
    const [api, setApi] = React.useState<CarouselApi>()
    const [current, setCurrent] = React.useState(0)
    const [snaps, setSnaps] = React.useState<number[]>([])

    React.useEffect(() => {
        if (!api) {
            return
        }

        const select = () => setCurrent(api.selectedScrollSnap() + 1)
        const sync = () => {
            setSnaps(api.scrollSnapList())
            select()
        }
        sync()
        api.on("select", select).on("reInit", sync)
        return () => {
            api.off("select", select).off("reInit", sync)
        }
    }, [api])

    return (
        <div>
            <Carousel aria-label="Services" opts={{
                align: "start",
                loop: true,
                startIndex: 0,
            }} className="w-full" setApi={setApi}>
                <CarouselContent className="-ml-[20px]">
                    {
                        products.map((p) => (
                            <CarouselItem aria-label={p.data.name} key={p.id} className="basis-[320px] pl-[20px]">
                                <InteractiveProductCard product={p} />
                            </CarouselItem>
                        ))
                    }
                </CarouselContent>
            </Carousel>

            <div className="flex items-center justify-center gap-2 mt-[10px]">
                <Button variant="link"
                    className="hover:bg-white/10 hover:scale-110 hover:border-1 cursor-pointer"
                    aria-label="Previous services"
                    onClick={() => api?.scrollPrev()}>
                    <SolarAltArrowLeftLineDuotone className="text-white hover:text-indigo-300 transition-colors duration-200" />
                </Button>
                {
                    snaps.map((snap, index) => (
                        <span key={snap}>
                            <FluentMdl2RadioBullet
                                className={"hover:text-indigo-300 transition-colors duration-200 size-[10px] "
                                    + (index === current - 1 ? "text-indigo-200" : "text-slate-500")} />
                        </span>
                    ))
                }
                <Button variant="link"
                    className="hover:bg-white/10 hover:scale-110 hover:border-1 cursor-pointer"
                    aria-label="Next services"
                    onClick={() => api?.scrollNext()}>
                    <SolarAltArrowRightLineDuotone className="text-white hover:text-indigo-300 transition-colors duration-200" />
                </Button>
            </div>
        </div>
    );
}
