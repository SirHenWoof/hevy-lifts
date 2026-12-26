// Front/back muscle overview for the replay.
// Public API
//   HevyMap.mount(rootEl, store, catalog[, options]) -> {destroy(), setCatalog(catalog)}
//     rootEl  : an empty <div class="bodymap"> supplied by the page. All markup is created here.
//     store   : HevyState store {get(), set(patch, source), on(evt, fn) -> off}.
//     catalog : exercise array, or an object with .exercises. Each exercise {id, title, sets,
//               muscles:{primary:[], assisting:[], stretching:[]}} using the muscle IDs below
//               (the shape produced by src/catalog.cjs createCatalog(workout).forList()).
//     options : {results:false} by default (HevyList owns the grouped results panel). Pass
//               {results:true} only for a standalone map with its own panel.
//   HevyMap.resultsFor(catalog, regionId) -> {primary, assisting, stretching, primarySetCount}
//     Pure. Each group is [{id, title, sets}] in catalog order. An exercise lands in exactly one
//     group (primary before assisting before stretching). Exercises without a muscles field are
//     ignored: nothing is derived or guessed.
//   HevyMap.css     -> scoped CSS string for the page to inline.
//   HevyMap.REGIONS -> [{id, label}], HevyMap.SIDES -> {front:[ids], back:[ids]}.
// Events
//   Publishes only store.set({filter:{regionId, side}}, 'map'). Never touches muscleGroup, which is
//   the in-clip isolation owned by the player. Tapping a listed lift calls
//   store.set({exerciseId}, 'map') and dispatches a bubbling 'hevymap:exercise' {id} DOM event.
// The outlines below are generated from the shipped anatomy mesh.
const HevyMap=(function(){
'use strict';
/*ANATOMY-BEGIN*/
const ANATOMY={"w":213,"h":483,"front":{"body":"M102.5 3l7 0l8 3l5.5 5.5l2 4l1 3l0 8l-1 2l3 1l0 8l-2 5l-3 2l1 4l-1 1l-1 12l4 8l6.5 4.5l11 5l4 0l5 -2l11 0l3 1l8.5 8.5l2 4l0 2l2 3l-1 37l2 2l0 4l1 1l-1 25l2 4l1 6l5 8l4 11l1 26l1 1l2 14l7 4l1 5l2 2l4 10l-1 5l-7.5 4.5l-7 1l-2 2l-2 0l-3 -1l-2.5 -2.5l-1 -7l2 -3l-2 -2l-1 -7l-2 -5l1 -2l0 -5l-18 -39l-3 -22l-5 -9l-3 -9l-3.5 -5.5l-2.5 1.5l-4 13l0 5l-1 1l-2 29l1.5 .5l1.5 2.5l1 7l5 11l8 26l4 7l0 9l1 1l0 13l-1 1l0 3l1 1l0 6l1 1l0 19l-1 1l-1 12l-2 6l0 31l5 15l0 9l1 2l-1 1l0 15l-1 1l-1 18l-1 1l0 11l1 1l0 6l2 3l0 5l3 6l0 2l5 6l0 2l3.5 2.5l2.5 3.5l-1 5l2 3l-1 1l0 3l-1.5 1.5l-35 0l-1.5 -1.5l1 -2l-1 -2l1 -1l0 -4l-1 -1l1 -1l0 -10l-1 -1l4 -3l0 -14l2 -2l0 -4l-1 -1l0 -4l-2 -4l0 -3l-4 -10l0 -3l-6 -16l0 -5l-1 -1l0 -30l1 -3l-3 -8l0 -9l-7 -13l-2 -9l-7 -15l-1 -8l-3 -6l-2 -14l-1.5 -1.5l-1.5 .5l-3 18l-2 2l-2 11l-7 15l-1 6l-7 13l-1 13l-2 4l0 4l1 1l0 27l-1 1l-1 9l-6 16l0 3l-6 18l0 6l2 2l0 14l3 2l-1 4l1 1l0 16l1 2l-1.5 1.5l-35 0l-2.5 -2.5l1 -12l6 -5l0 -2l4 -5l3 -6l1 -10l2 -1l0 -27l-1 -1l-1 -17l-1 -1l0 -15l1 -1l1 -9l4 -12l0 -12l-1 -1l1 -14l-2 -5l0 -6l-2 -7l0 -22l1 -1l0 -6l1 -1l0 -2l-2 -1l0 -3l1 -1l0 -14l1 -1l1 -7l4 -7l0 -3l6 -18l6 -14l1 -8l3 -2l0 -3l-1 -1l0 -11l-1 -1l0 -9l-1 -1l-1 -11l-4 -12l-2 0l-4 8l0 2l-7 13l-1 10l-2 6l0 5l-3 9l-11 21l0 2l-5 11l1 2l0 6l-1 1l-1 7l-2 3l2 3l-1 6l-5.5 4.5l-2 0l-2 -2l-8 -1l-2 -2l-4.5 -1.5l-1 -8l3 -5l1 -4l2 -2l1 -4l4.5 -2.5l2.5 -3.5l0 -4l2 -6l0 -8l1 -1l0 -18l3 -9l8 -15l0 -4l2 -4l-2 -18l1 -1l0 -7l3 -6l0 -6l-1 -1l0 -30l4 -9l7.5 -7.5l3 -1l11 0l1 1l9 1l16.5 -8.5l5 -10l-1 -2l0 -6l-1 -1l0 -5l1 -2l-4 -3l-1 -7l-1 -1l0 -3l3 -2l0 -11l2 -5l3.5 -4.5z","gear":"M72.5 198l6 2l14 0l1 1l41 -1l5 -2l2 1l15.5 46.5l4 7l1 23l-18.5 3.5l-7 3l-15 3l-9 4l-1.5 -.5l-1 -3l-2 -14l-1.5 -1.5l-1.5 .5l-3.5 18.5l-21 -7l-12 -2l-12 -4l-6 0l-.5 -3.5l1 -1l0 -14l1 -1l0 -4l5 -10l0 -3l6 -18l6 -14l1 -8zM49.5 437l12 1l1 1l5 -1l1.5 1.5l0 14l3 2l-1 4l1 1l0 16l1 2l-1.5 1.5l-35 0l-2.5 -2.5l1 -12l6 -5l0 -2l4 -5l3 -6zM159.5 437l3.5 .5l1 2l0 5l4 10l4 4l0 2l3.5 2.5l2.5 3.5l0 3l-1 1l2 4l-1 1l0 3l-1.5 1.5l-35 0l-1.5 -1.5l1 -2l-1 -2l1 -1l0 -4l-1 -1l1 -1l0 -10l-1 -1l4 -3l0 -14l1.5 -1.5l4 1l1 -1l8 0z","regions":{"chest":"M82.5 85l12 0l1 1l8 0l1.5 1.5l0 45l-2.5 2.5l-3 0l-1 1l-7 0l-1 -1l-5 0l-8 -3l-4.5 -3.5l-8 -13l-4.5 -4.5l-1 0l-1.5 -2.5l6 -11l8.5 -9.5l5 -2l4 0zM118.5 85l11 0l1 1l4 0l7 3l10.5 13.5l2 4l0 4l-5 3l-6 9l-1 3l-5.5 5.5l-9 4l-13 1l-1 -1l-4 0l-1.5 -1.5l0 -16l-1 -1l0 -10l1 -1l0 -18l1.5 -1.5l8 0z","shoulders":"M48.5 77l11 0l1 1l7 1l4.5 3.5l-2 1l2 5l-8 9l-3 6l-2 2l0 2l-1 1l1 2l-3.5 2.5l-9 0l-4 2l-3.5 7.5l0 2l-2 2l-1.5 3.5l-.5 -4.5l-1 -1l0 -30l2 -3l0 -2l2 -4l7.5 -7.5l2 0zM152.5 77l11 0l1 1l2 0l8.5 8.5l2 4l0 2l2 3l0 19l-1 1l-.5 15.5l-5.5 -10.5l-1 -4l-2.5 -2.5l-2 0l-1 -1l-8 0l-3 -2l-.5 -4.5l-2 -4l-9 -12l-3 -2l3 -4l0 -1l-2.5 -.5l0 -1l5 -3l6 -1z","biceps":"M58.5 111l2 0l2.5 2.5l0 5l-2 3l3 4l-1.5 .5l-1.5 2.5l4 3l0 1l-2 1l0 2l2 3l-7 16l-1.5 1.5l-.5 -1.5l3 -7l0 -4l1 -1l-.5 -3.5l-4.5 14.5l-5.5 5.5l-8 4l-2 -1l-1.5 -2.5l0 -2l-3 -6l0 -4l-1 -1l0 -7l1 -1l1 -8l6.5 -15.5l4 -2l8 0l1 2zM152.5 111l1 0l4 4l1 -2l7 0l1 1l2 0l2.5 2.5l1 4l2 3l0 2l2 3l1 7l2 5l0 4l-1 1l0 5l-1 1l-1 5l-2 4l-2.5 2.5l-6 -2l-8.5 -8.5l-3.5 -12.5l-.5 4.5l4 11l-.5 1.5l-2.5 -3.5l-2 -4l0 -2l-3 -5l-1 -5l2 -3l-3 -3l4 -3l-3 -4l4 -3l-3 -4l0 -4z","brachialis":"M36.5 128l.5 1.5l-1 1l-1 8l-1 1l0 7l1 1l0 4l2 4l0 3l-1 1l0 4l-2.5 1.5l-.5 -4.5l-1 -1l0 -11l-1 -1l0 -2l1 -1l0 -7zM176.5 129l1.5 3.5l2 2l0 4l1 1l0 15l-1 1l-.5 9.5l-2.5 -1.5l0 -2l-1 -1l0 -6l2 -4l0 -5l1 -1l0 -4l-1 -1l-1 -8l-1 -1z","forearms":"M35.5 166l9 1l7 4l.5 4.5l-1 1l0 5l-1 1l-1 10l-1 1l-2 8l-11 21l0 2l-3 5l-1 5l-5.5 8.5l-4 0l-2.5 -3.5l-1 -5l-2 -1l1 -1l0 -4l1 -1l0 -4l1 -1l0 -8l1 -1l0 -18l1 -1l2 -8l8 -16l2 -3zM173.5 166l4 0l2.5 3.5l2 1l1 4l3 6l2 2l0 2l2 3l0 2l2 4l0 8l1 1l0 17l1 1l0 4l1 1l1 8l-2 2l0 4l-2.5 3.5l-4 0l-5.5 -7.5l-3 -10l-8 -15l0 -2l-7 -14l0 -5l-1 -1l-1 -10l-1 -1l0 -6l7.5 -4.5l4 0z","core":"M63.5 118l3 0l6.5 10.5l3 2l-2 1l3 4l0 2l-2 1l2.5 4.5l2.5 -.5l0 -7l1.5 -2.5l4 2l5 0l1 1l7 0l1 -1l4.5 -.5l-2 7l-3 2l4 3l0 2l1 1l-1 7l-5 4l1.5 .5l3.5 4.5l0 2l1 1l-1 1l0 5l-3.5 3.5l-3.5 .5l5 3l1 5l1 1l0 4l-3.5 7.5l-3 0l-1 1l-3 0l-1 -1l-2 1l-11 0l-1 -1l-3 0l-1.5 -1.5l0 -3l-1 -1l0 -11l-1 -1l-1 -16l-1 -1l0 -5l-1 -1l-1 -7l-2 -3l0 -3l1 -1l-2 -2l1 -5l-2 -2l0 -2l1.5 -.5l.5 -1.5l-4 -3l1 -2l2 -1l-3 -4zM146.5 118l3 0l2.5 3.5l-4 3l0 1l3 2l0 1l-4 3l3 3l-2 3l1 5l-2 2l2 4l-3 2l-1 7l-1 1l0 4l-1 1l-1 12l-1 1l0 16l-1 1l0 4l-1.5 1.5l-3 0l-1 1l-20 -1l-2 -1l-1.5 -2.5l0 -2l-1 -1l0 -7l1 -1l0 -2l3.5 -3.5l4.5 -1.5l-2.5 -.5l-2 1l-2 -1l-2.5 -2.5l0 -3l-1 -1l0 -3l2 -5l4 -2l-5 -4l0 -3l-1 -1l0 -5l1 -2l1.5 -1.5l2.5 -.5l-3 -2l-2 -6l4.5 -.5l1 1l7 0l1 -1l9 -1l1.5 2.5l0 5l1.5 1.5l5.5 -6.5l-.5 -.5l-2 2l-1.5 -.5l1 -4l3 -3l-3 0l5 -5l1 -3zM105.5 141l.5 3.5l1 1l-.5 8.5l-.5 -3.5l-1 -1zM106.5 172l0 29l-.5 -18.5l-1 -1z","triceps":"M63.5 142l.5 5.5l-11.5 23.5l-.5 -1.5l1 -1l0 -5l1 -1l0 -2l4 -6zM148.5 143l1.5 .5l4 10l4 5l1 6l1 1l-.5 4.5l-6.5 -13.5l0 -2l-2 -2l-3 -6z","upper-back":"M90.5 61l1.5 1.5l0 3l-1 1l-1 7l-2.5 3.5l-6 4l-8 1l-1 1l-4.5 -3.5l17.5 -8.5zM121.5 61l6 10l17.5 8.5l-5.5 3.5l-5 -2l-4 0l-7.5 -6.5l-1 -7l-1 -1z"},"seams":"M90.5 61l1.5 1.5l0 3l-2 8l-2.5 3.5l-6 4l-9 2l-4.5 -3.5l17.5 -8.5zM121.5 61l6 10l17.5 8.5l-5.5 3.5l-9 -2l-7.5 -6.5l-2 -8zM48.5 77l16 1l7.5 4.5l-2.5 1.5l-2 -2l-17 0l-8 8l.5 -5.5l-1 -1zM45.5 78l2.5 .5l-6 5l1 5l-6 14l-1.5 27.5l-1.5 -5.5l0 -30l4 -9zM152.5 77l2 1l9 -1l7.5 6.5l-2 4l3 5l-10.5 -10.5l-21 1l3 -3zM164.5 78l2 0l8.5 8.5l4 9l-1.5 35.5l-1.5 -2.5l1 -18l-2 -11l-6 -12l2 -4zM50.5 82l17 0l4.5 6.5l-13 17l-1 3l1 2l-3.5 2.5l-9 0l-4 2l-6 13l-.5 -15.5l2 -14l4 -8zM145.5 82l16 0l8.5 7.5l5 10l2 20l-.5 7.5l-1.5 -.5l-4 -10l-2.5 -2.5l-11 -1l-3.5 -2.5l0 -4l-2 -4l-9 -12l-3 -2l3 -5zM82.5 85l12 0l9 1l1.5 1.5l0 45l-2.5 2.5l-11 1l-14 -4l-4.5 -3.5l-8 -13l-7 -7l6 -11l8.5 -9.5zM118.5 85l11 0l12 4l10.5 13.5l2 4l0 4l-5 3l-7 12l-5.5 5.5l-9 4l-13 1l-6.5 -2.5l0 -16l-1 -1l1 -29l1.5 -1.5zM58.5 111l2 0l2.5 2.5l0 5l-2 2l1 7l-3 15l-4 11l-10.5 8.5l1.5 -2.5l-1 -10l3 -16l6 -16zM152.5 111l5.5 4.5l6 16l2 7l0 7l2 5l-.5 11.5l-10.5 -9.5l-3 -9l-4 -19l2 -3l-3 -4l0 -4zM46.5 113l8 0l.5 3.5l-6 14l-3 11l-1 8l1 10l-4.5 3.5l-2.5 -1.5l-4 -10l-1 -12l7 -22l1.5 -2.5zM158.5 113l10 1l3.5 4.5l5 13l2 9l-1 10l-4 10l-2.5 2.5l-4.5 -2.5l1 -10l-2 -5l0 -7l-8 -21zM63.5 118l3.5 .5l8.5 12.5l-8 -4l-6.5 -5.5zM146.5 118l3 0l2.5 3.5l-14.5 9.5zM61.5 129l3.5 2.5l-2 2l2 5l-8.5 17.5l3.5 -13.5zM150.5 129l1.5 2.5l1 13l3.5 12.5l-4.5 -7.5l-4 -11l2 -4l-3 -3zM64.5 125l6 3l4.5 4.5l2 3l-.5 2.5l-15.5 -9.5zM147.5 125l3.5 3.5l-14.5 9.5l.5 -4.5zM176.5 129l3.5 5.5l1 5l-1.5 25.5l-2.5 -1.5l-1 -3l0 -6l3 -10zM36.5 128l-2.5 11.5l0 7l3 12l-1 5l-2.5 1.5l-2.5 -19.5l1 -8zM65.5 132l3 1l7.5 6.5l1.5 5.5l-14.5 -9.5l0 -2zM146.5 132l3.5 3.5l-14.5 9.5l.5 -4.5zM81.5 133l10 3l7 0l5 -2l.5 1.5l-3.5 7.5l-18 4l-2.5 -3.5l0 -8zM128.5 134l3 0l1.5 2.5l0 5l-3.5 5.5l-5 -2l-10 -1l-3.5 -2.5l-2 -5l.5 -1.5l12 1zM147.5 137l1.5 5.5l-6.5 4.5l-3 0l-3 3l-.5 -3.5l5.5 -1.5l4 -3zM65.5 138l1.5 .5l-1 2l2.5 2.5l8.5 3.5l-.5 3.5l-12.5 -7.5l0 -3zM66.5 139l6 3l3.5 3.5l-1.5 .5l-6 -3l-2.5 -2.5zM66.5 145l8 3l2.5 2.5l0 8l2 4l0 10l1 1l-2 19l1 4l6.5 3.5l-7 0l-1 -2l-3 1l-1.5 -1.5l-2 -25l-4 -18l1 -4l-2 -2zM145.5 139l1.5 .5l-1.5 2.5l-4 3l-4.5 .5l1.5 -2.5zM146.5 144l-1.5 6.5l1 2l-5 24l-1 21l-5.5 2.5l-7 0l6.5 -3.5l-1 -28l1 -8l2 -4l0 -6l3.5 -3.5l3 0zM105.5 141l1.5 4.5l-.5 8.5l-1.5 -4.5zM106.5 172l0 29l-.5 -18.5l-1 -1zM63.5 142l.5 5.5l-3.5 6.5l-.5 -2.5zM133.5 142l2.5 5.5l0 9l-2 4l-1 8l1 28l-7.5 3.5l-4 0l3.5 -11.5l-2 -12l5 -4l1 -4l-1 -9l3 -7l-1 -7zM78.5 143l3.5 3.5l-1 8l3 6l-1 10l1 3l5 4l-2 4l0 9l2.5 9.5l-6 -1l-2 -2l-1 1l-2.5 -5.5l2 -16l-1 -14l-2 -4l0 -13zM148.5 143l2.5 2.5l1.5 8.5l-4.5 -7.5zM95.5 144l5 0l2.5 2.5l1 3l-1 7l-5.5 4.5l-13 0l-2.5 -2.5l-1 -4l1 -7zM111.5 144l7 0l12 3l1.5 5.5l-3 8l-15.5 -.5l-3.5 -3.5l-1 -4l0 -5zM152.5 150l5.5 8.5l2 7l-.5 4.5l-6.5 -13.5zM60.5 149l-1.5 9.5l-6.5 12.5l1.5 -10.5zM115.5 160l13.5 1.5l1 7l-1 4l-3.5 3.5l-11 2l-4.5 -3.5l-1 -4l1 -6l1.5 -2.5zM84.5 161l15 0l4.5 7.5l-1 6l-3.5 3.5l-12 -1l-4.5 -6.5l0 -7zM35.5 166l4.5 .5l-3.5 6.5zM41.5 167l3 0l7 4l.5 3.5l-3.5 -4.5l-4 4l-.5 -5.5zM22.5 222l1.5 6.5l-2 6l2.5 2.5l2 -3l1.5 4.5l-2.5 4.5l-4 0l-3.5 -7.5l3 -6l0 -3l2 -1zM173.5 166l4.5 .5l-2.5 5.5l-2.5 -3.5zM168.5 167l3.5 .5l-3 1l-1 5l-2.5 -2.5l-3 0l-1 5l-.5 -4.5zM188.5 224l1 2l1.5 -1.5l1 6l2 3l0 6l-2.5 3.5l-4 0l-3.5 -4.5l0 -2l1.5 1.5l1 -3l4.5 4.5zM33.5 167l2.5 .5l0 8l-9 20l-5.5 30.5l.5 -7.5l-2 3l1 -25l3 -10zM40.5 167l3.5 1.5l1 3l-1 4l-11 24l-8 24l-2.5 2.5l4.5 -30.5l9 -22zM172.5 167l12.5 26.5l5 27l-.5 5.5l-3.5 -6.5l-8 -24l-10 -21l1 -6zM177.5 167l2.5 1.5l11 25l1 21l1 1l0 8l-1.5 3.5l.5 -7.5l-2 4l-5 -30l-9 -20zM48.5 170l2.5 2.5l0 4l-4 16l-19 36l-2 7l-3 2l1 2l-1.5 .5l-.5 -7.5l8 -25l13 -31zM186.5 181l5.5 12.5l-.5 7.5l-.5 -7.5zM162.5 171l3 0l3.5 4.5l9 20l11 31l2 8l-1 1l.5 4.5l-2.5 -2.5l1 -1l-3 -2l-3 -10l-17 -31l-4 -15zM30.5 172l.5 1.5l-9 19l-1.5 17.5l-.5 -14.5l3 -9zM50.5 177l.5 4.5l-2 11l-3 9l-14 24l-4.5 12.5l-.5 -2.5l6 -17l14 -26zM162.5 179l3.5 14.5l14 26l6 17l-.5 1.5l-2.5 -7.5l-19 -36l-2 -11zM89.5 177l10 3l2.5 3.5l1 8l-3.5 7.5l-7 1l-4.5 -4.5l-1 -14zM119.5 177l4 0l1.5 2.5l1 4l-1 10l-2.5 5.5l-8 0l-3.5 -3.5l-1 -10l4.5 -6.5zM19.5 218l.5 4.5l-2.5 9.5l-.5 -3.5zM21.5 218l.5 3.5l-3.5 12.5l-.5 -2.5zM180.5 220l5.5 13.5l-.5 2.5l-5.5 -14.5zM191.5 219l2.5 9.5l-.5 3.5l-2.5 -8.5zM31.5 222l.5 1.5l-4.5 11.5l-.5 -2.5z"},"back":{"body":"M102.5 3l7 0l8 3l5.5 5.5l2 4l1 3l0 8l-1 2l3 1l0 8l-2 5l-3 2l1 4l-1 1l-1 12l4 8l6.5 4.5l11 5l4 0l5 -2l11 0l3 1l8.5 8.5l2 4l0 2l2 3l-1 37l2 2l0 4l1 1l-1 25l2 4l1 6l5 8l4 11l1 26l1 1l2 14l7 4l0 3l3 4l4 10l-1 5l-7.5 4.5l-7 1l-2 2l-2 0l-3 -1l-2.5 -2.5l-1 -7l2 -3l-2 -2l-1 -7l-2 -5l1 -2l0 -5l-18 -39l-3 -22l-5 -9l-3 -9l-3.5 -5.5l-2.5 1.5l-4 13l0 5l-1 1l-2 29l1.5 .5l1.5 2.5l1 7l5 11l8 26l4 7l0 9l1 1l0 13l-1 1l0 3l1 1l0 6l1 1l0 19l-1 1l-1 12l-2 6l0 31l5 15l0 9l1 2l-1 1l0 15l-1 1l-1 18l-1 1l0 11l1 1l0 6l2 3l0 5l2 6l6 10l3.5 2.5l2.5 3.5l-1 5l2 3l-1 1l0 3l-1.5 1.5l-35 0l-1.5 -1.5l1 -2l-1 -2l1 -1l0 -4l-1 -1l1 -1l0 -10l-1 -1l4 -3l0 -14l2 -2l0 -4l-1 -1l0 -4l-2 -4l0 -3l-4 -10l0 -3l-6 -16l0 -5l-1 -1l0 -30l1 -3l-3 -8l0 -9l-7 -13l-2 -9l-7 -15l-1 -8l-3 -6l-2 -14l-1.5 -1.5l-1.5 .5l-3 18l-2 2l-2 11l-7 15l-1 6l-7 13l-1 13l-2 4l0 4l1 1l0 27l-1 1l-1 9l-6 16l0 3l-6 18l0 6l2 2l0 14l3 2l-1 4l1 1l0 16l1 2l-1.5 1.5l-35 0l-2.5 -2.5l1 -12l6 -5l0 -2l4 -5l3 -6l1 -10l2 -1l0 -27l-1 -1l-1 -17l-1 -1l0 -15l1 -1l1 -9l4 -12l0 -12l-1 -1l1 -14l-2 -5l0 -6l-2 -7l0 -22l1 -1l0 -6l1 -1l-2 -3l0 -3l1 -1l0 -14l1 -1l1 -7l4 -7l0 -3l6 -18l6 -14l1 -8l3 -2l0 -3l-1 -1l0 -11l-1 -1l0 -9l-1 -1l-1 -11l-4 -12l-2 0l-4 8l0 2l-7 13l-1 10l-2 6l0 5l-3 9l-11 21l0 2l-5 11l1 2l0 6l-1 1l-1 7l-2 3l2 3l-1 6l-5.5 4.5l-2 0l-2 -2l-8 -1l-2 -2l-4.5 -1.5l-1 -8l3 -5l1 -4l2 -2l1 -4l4.5 -2.5l2.5 -3.5l0 -4l2 -6l0 -8l1 -1l0 -18l3 -9l8 -15l0 -4l2 -4l-2 -18l1 -1l0 -7l3 -6l0 -6l-1 -1l0 -30l4 -9l7.5 -7.5l3 -1l11 0l1 1l9 1l16.5 -8.5l5 -10l-1 -2l0 -6l-1 -1l0 -5l1 -2l-4 -3l-1 -7l-1 -1l0 -3l3 -2l0 -11l2 -5l3.5 -4.5z","gear":"M72.5 198l67 0l2 1l15.5 46.5l4 7l1 23l-10.5 4.5l-.5 -1.5l-1.5 -.5l-2 3l-4 0l-15 5l-13 2l-1 1l-3.5 -.5l-3 -17l-1.5 -1.5l-1.5 .5l-3.5 18.5l-5 0l-4 -2l-24 -5l-3 -1l-3 -4l-1 2l-10 -2l-1.5 -1.5l0 -3l1 -1l0 -14l1 -1l0 -4l5 -10l0 -3l6 -18l6 -14l1 -8zM49.5 437l10 0l1 1l2 -1l1 1l4 0l1.5 1.5l0 14l3 2l-1 4l1 1l0 16l1 2l-1.5 1.5l-35 0l-2.5 -2.5l1 -12l6 -5l0 -2l4 -5l3 -6zM153.5 437l9.5 .5l1 2l0 5l3 8l4 5l1 3l3.5 2.5l2.5 3.5l-1 5l2 3l-1 1l0 3l-1.5 1.5l-35 0l-1.5 -1.5l1 -2l-1 -2l1 -1l0 -4l-1 -1l1 -1l0 -10l-1 -1l4 -3l0 -14l1.5 -1.5l7 0z","regions":{"shoulders":"M48.5 77l11 0l1 1l4 0l2 1l.5 .5l-3 2l0 3l-1 1l4 6l-4.5 2.5l-5.5 5.5l-1 6l-1 1l0 7l-1.5 .5l-1 -1l-4 0l-1 1l-3 0l-3 2l-2.5 2.5l-2 4l-1.5 6.5l-.5 -3.5l-1 -1l0 -30l2 -3l0 -2l2 -4l7.5 -7.5l2 0zM152.5 77l11 0l1 1l2 0l8.5 8.5l2 4l0 2l2 3l0 19l-1 1l-.5 14.5l-.5 -3.5l-3 -7l-5.5 -5.5l-8 -1l-3 2l-.5 -.5l1 -7l-2 -4l0 -3l-4.5 -5.5l-5.5 -3.5l3 -4l0 -6l-3 -2z","brachialis":"M33.5 134l.5 3.5l-1 1l0 9l-1.5 .5l-.5 -2.5l1 -1l0 -7zM179.5 134l.5 4.5l1 1l-.5 15.5l-.5 -13.5l-1 -1z","forearms":"M35.5 170l8 3l3 0l1 -1l1 1l3.5 .5l-1 1l1 1l-1 1l0 5l-1 1l0 4l-1 1l0 5l-1 1l-2 8l-11 21l0 2l-3 5l-1 5l-2.5 1.5l-2 3l-7 4l-2.5 -1.5l0 -3l-1 -1l1 -3l-1 -1l1 -1l0 -4l1 -1l0 -4l1 -1l0 -8l1 -1l0 -18l1 -1l2 -8l7 -14l1.5 -1.5l3 0zM176.5 170l5 1l1.5 1.5l0 2l3 6l2 2l0 2l2 3l0 2l2 4l0 8l1 1l0 17l1 1l0 4l1 1l0 4l1 1l0 10l-2.5 2.5l-3 -1l-4 -4l-1 0l-1 -2l-2.5 -.5l-3 -10l-8 -15l0 -2l-7 -14l0 -5l-1 -1l0 -4l-1 -1l-1 -10l3.5 -1.5l1 1l4 0z","core":"M142.5 165l.5 3.5l-1 1l0 6l-1 1l0 16l-1 1l-.5 3.5l-1.5 -2.5l0 -18l3 -6zM70.5 166l3.5 8.5l0 3l1 1l0 13l-1 1l-.5 5.5l-.5 -3.5l-1 -1l0 -11l-1 -1l0 -9l-1 -1z","triceps":"M48.5 113l4 0l2 1l1.5 2.5l0 4l1 1l1 7l1 1l2 8l2 3l1 7l-5 9l0 2l-6 12l-2.5 1.5l-2 -3l-.5 2.5l-1.5 1.5l-3 0l-4.5 -2.5l-.5 -6.5l-2 2l-2.5 -.5l-1 -10l-1 -1l0 -6l1 -1l1 -15l2 -4l1 -6l2 -4l2.5 -2.5l3 -2l3 0zM160.5 113l8 1l5.5 5.5l3 7l1 6l1 1l0 7l1 1l0 18l-1 1l0 4l-1.5 1.5l-2 0l-1 -1l-.5 5.5l-4.5 2.5l-4 0l-2 -4l-2 3l-1.5 -.5l-4 -8l0 -2l-3 -5l0 -2l-4 -6l0 -5l6 -16l0 -3l2 -5l0 -4zM172.5 160l-.5 1.5l1.5 3.5l.5 -2.5z","lats":"M64.5 93l.5 .5l-3 3l0 2l-1 1l1 3l5.5 5.5l3 1l8 6l1 2l5 2l3 0l1.5 1.5l7 12l0 2l2 3l0 2l2 4l0 10l-1 1l0 5l-1 1l-1 7l-1 1l-3 11l-2 3l-1 5l-6.5 7.5l-2 0l-1.5 -2.5l-1 -6l-3 -5l-3 -10l-2 -3l0 -2l-8 -22l0 -4l-2 -3l0 -2l-3 -7l0 -3l-2 -5l0 -4l-1 -1l0 -9l1 -1l1 -6zM148.5 93l3 2l4.5 5.5l0 3l2 4l-1 12l-1 1l0 3l-1 1l0 3l-1 1l-2 8l-2 3l-1 9l-2 2l0 2l-1 1l-5 17l-2 3l-1 5l-4 7l-2 8l-1.5 1.5l-2 0l-6.5 -8.5l0 -3l-6 -15l0 -3l-2 -5l0 -4l-1 -1l0 -4l-1 -1l0 -2l1 -1l0 -5l1 -1l1 -5l8 -15l2.5 -2.5l6 -1l2 -3l4 -2l3 -3l3 -1l6.5 -5.5l1 -2l0 -4l-2 -2z","upper-back":"M95.5 50l1 2l1 -1l4 1l2.5 2.5l0 2l1 1l0 17l1 1l0 9l-1 1l-.5 71.5l-1.5 -2.5l-1 -5l-2 -3l0 -3l-1 -1l-1 -5l-2 -3l0 -2l-7 -12l-1.5 -1.5l-3 0l-5 -2l-.5 -1.5l-5.5 -4.5l-6 -3l-6.5 -7.5l1 -4l5 -5l-4 -6l1 -1l0 -3l3.5 -2.5l2 0l16 -8zM116.5 50l1.5 1.5l4 8l0 2l5.5 9.5l11 6l7 2l3.5 2.5l0 6l-3 4l5 6l0 4l-3.5 4.5l-14 9l-2 3l-6 1l-2.5 2.5l-8 15l0 2l-2 4l0 3l-2 3l-2 8l-1.5 .5l-.5 -14.5l1 -1l0 -32l-1 -1l0 -45l1 -1l0 -7l3.5 -3.5z"},"seams":"M95.5 50l1.5 2.5l-7 17l-10.5 7.5l-11 4l-4 3l-.5 -2.5l1.5 -1.5l20.5 -9.5zM116.5 50l9.5 19.5l12.5 7.5l9 3l1.5 1.5l-.5 2.5l-4 -3l-17 -7l-5.5 -5.5l-6 -15zM97.5 51l4 1l3.5 5.5l1 27l-1 1l-.5 71.5l-8.5 -24.5l-9 -15l-1 -14l-2 -4l-6.5 -5.5l-10 -3l-4.5 -5.5l3.5 -3.5l9 -3l11 -6l5.5 -6.5zM113.5 51l2.5 .5l6 17l5.5 5.5l19 8l2.5 2.5l0 3l-5.5 4.5l-10 3l-5.5 5.5l-3 19l-4 5l-6 12l-6 20l-1.5 .5l-.5 -93.5l1 -8zM48.5 77l6 1l5 -1l7.5 2.5l-3 2l-1 7l-5.5 -.5l-2.5 7.5l-11 7l-3 8l0 2l3 2l-5 4l-1.5 3.5l.5 -10.5l7 -12l-1 -7l3 -4l-6 -5l11.5 -2.5l.5 -1.5zM45.5 78l4 0l3 1l.5 1.5l-5.5 2.5l-6.5 .5l6 5l-3 4l1 7l-7 12l-2.5 17.5l-1.5 -4.5l0 -30l4 -9zM152.5 77l2 1l9 -1l-4 4l6 2l5 -1l1.5 1.5l-3.5 1.5l-2.5 3.5l3 6l-2 3l1.5 4.5l-6 -5l-4.5 -.5l-2.5 -8.5l-5 1l-1.5 -1.5l0 -6l-3 -2zM169.5 103l5.5 9.5l.5 10.5l-1.5 -3.5l-5 -5l1.5 -1.5l1.5 .5zM162.5 78l4 0l3.5 4.5l-4.5 .5l-6 -2zM170.5 84l2 0l2.5 2.5l4 9l-1.5 34.5l-2.5 -10.5l0 -7l-8 -14l2 -4l-3 -6zM63.5 87l3.5 4.5l-10 8l-2 7l0 7l-12.5 .5l-1.5 -3.5l3 -8l11 -7l2.5 -7.5l5 1zM148.5 88l2 1l5 -1l2.5 8.5l4.5 .5l6.5 5.5l3 8l-.5 3.5l-1 -1l-1 1l-9 -1l-3.5 1.5l1 -7l-2 -7l-4.5 -5.5l-5.5 -3.5zM67.5 91l10 3l6.5 5.5l2 4l1.5 15.5l-8 -2l-1 -2l-11 -7l-5.5 -5.5l-1 -2l1 -4zM144.5 91l6.5 6.5l-1 6l-16.5 11.5l-2 3l-6 1l.5 -10.5l2 -8l5.5 -5.5zM63.5 142l10.5 22.5l4 15l-.5 4.5l-6.5 -15.5l-8 -24zM148.5 144l.5 4.5l-2 2l-6 20l-6.5 14.5l.5 -7.5l4 -14zM62.5 94l1.5 .5l-3 5l1 3l16.5 13.5l-14 -4l-7.5 -5.5l-1 -2l1 -5zM149.5 94l5.5 4.5l1 7l-4.5 4.5l-8 4l-10 2l16.5 -12.5l1 -6l-2 -2zM156.5 104l1.5 7.5l-3 16l-5 14l-11 22l-4 14l-2 14l-2.5 3.5l-2 0l-6.5 -8.5l0 -3l-6 -15l-4 -18l1 -8l8 -18l4.5 -5.5l18 -5l8 -4zM56.5 105l3 4l5 3l23 7l5.5 7.5l7 17l0 10l-3 14l-7 20l-6.5 7.5l-2 0l-1.5 -2.5l-6 -28l-10 -20l-6 -16l-3 -13l0 -9zM48.5 113l6.5 1.5l1 7l-9 21l-3 11l-5 10l-2.5 2.5l-2 0l-2.5 -11.5l2 -22l5 -14l5.5 -4.5zM160.5 113l8 1l5.5 5.5l3 7l3 15l0 18l-2.5 6.5l-3.5 -1.5l-3 -6l-10 -28l-4 -7l0 -8zM156.5 120l6.5 18.5l3 5l-2 3l-1.5 19.5l-3 0l-2.5 -2.5l-8 -15l1 -9l2 -3zM56.5 121l1.5 7.5l5 12l1 7l-9 17l-1.5 1.5l-3 0l-1.5 -18.5l-2 -5zM33.5 134l-.5 13.5l-1.5 .5l.5 -10.5zM179.5 134l1.5 5.5l-.5 15.5zM47.5 144l1.5 3.5l1 18l-2 6l-1.5 1.5l-3 0l-4.5 -2.5l0 -7zM165.5 144l8.5 21.5l0 5l-4.5 2.5l-4 0l-2.5 -6.5l1 -20zM58.5 157l.5 1.5l-6 12l-2.5 1.5l-1.5 -5.5l4.5 -.5zM156.5 162l3 4l3 0l1.5 1.5l-2.5 4.5l-1.5 -.5l-4 -8zM142.5 165l-1.5 27.5l-1.5 4.5l-1.5 -2.5l0 -18zM70.5 166l4.5 12.5l0 13l-1.5 6.5l-1.5 -4.5zM35.5 170l4.5 1.5l-4.5 4.5l-1.5 -2.5zM47.5 172l4.5 1.5l-2 1l.5 3.5l-2 -4l-3.5 3.5l0 -4zM23.5 231l-.5 8.5l1 1l-4.5 2.5l-2.5 -1.5l-1 -5l2.5 -1.5l1 4zM176.5 170l1.5 .5l0 6l-4.5 -4.5l-2.5 1.5l1 1l-.5 4.5l-2.5 -5.5zM164.5 172l3.5 1.5l-.5 5.5l-3 -5l-1.5 .5l.5 3.5l-.5 -2.5l-2 0l1 -1l-1 -1zM189.5 232l3 7l1.5 -.5l.5 -3.5l1.5 2.5l0 3l-2.5 2.5l-4.5 -2.5l.5 -2.5l-1.5 .5l2 -3zM32.5 171l2.5 .5l-1 2l1 4l-9 22l-4 25l-4.5 11.5l-.5 -2.5l3 -12l1 -24l4 -12zM178.5 171l2.5 .5l9 20l5.5 45.5l-5.5 -15.5l-3 -21l-9 -22zM30.5 172l-.5 4.5l-5 9l-4 12l-.5 11.5l-.5 -13.5l3 -9zM38.5 172l2.5 .5l0 6l-10 27l-8 28l-3.5 5.5l-.5 -5.5l2 -4l5 -30l8 -21zM173.5 172l1.5 .5l4 7l8 21l3 21l4 14l-.5 3.5l-3.5 -4.5l-8 -28l-10 -27l-1 -6zM182.5 172l9.5 21.5l-.5 7.5l-1.5 -9.5l-7 -14zM44.5 173l.5 5.5l-4 10l0 6l-5 19l-6 12l-3 11l-3.5 3.5l-.5 -5.5l8 -29l7 -21zM168.5 173l6.5 12.5l7 21l8 29l-.5 4.5l-1.5 -.5l.5 -1.5l-1 1l-1.5 -1.5l-3 -11l-6 -12l-4 -14l-1 -11l-4 -10zM48.5 174l.5 3.5l-4 12l0 7l-2 8l-8 19l-2 0l.5 2.5l-1.5 -2.5l7 -20l2 -15l5 -12zM50.5 174l.5 2.5l-4 13l0 7l-7.5 17.5l-.5 -1.5l4 -8l2 -8l1 -11zM161.5 174l5.5 12.5l1 12l6 15l-.5 1.5l-6.5 -13.5zM163.5 174l3.5 3.5l5 12l1 11l8 24l-.5 1.5l-6.5 -10.5l-5 -13l-1 -11zM50.5 178l.5 3.5l-3.5 14.5l-.5 -6.5zM162.5 179l2.5 8.5l.5 9.5l-3.5 -13.5zM31.5 223l.5 1.5l-5.5 14.5l-.5 -1.5zM33.5 223l.5 1.5l-4.5 11.5l-.5 -2.5zM179.5 224l2.5 4.5l1.5 7.5l-4.5 -10.5z"}};
/*ANATOMY-END*/
// Canonical muscle ids are hevy-data-lead's MUSCLES in src/catalog.cjs. All deltoid heads draw as
// 'shoulders'; the trapezius has no catalog id and draws as part of 'upper-back'. Shoulders and
// forearms are clearly visible from behind, so the back figure offers them too.
const REGIONS=[
 {id:'chest',label:'Chest'},{id:'shoulders',label:'Shoulders'},{id:'biceps',label:'Biceps'},
 {id:'brachialis',label:'Brachialis'},{id:'forearms',label:'Forearms'},{id:'core',label:'Core'},
 {id:'triceps',label:'Triceps'},{id:'lats',label:'Lats'},{id:'upper-back',label:'Upper back'}
];
const LABEL={};REGIONS.forEach(r=>{LABEL[r.id]=r.label});
const SIDES={
 front:['chest','shoulders','biceps','brachialis','forearms','core'],
 back:['shoulders','upper-back','lats','triceps','forearms']
};
const GROUPS=['primary','assisting','stretching'];
const GROUP_LABEL={primary:'Primary',assisting:'Assisting',stretching:'Stretching'};
const SVGNS='http://www.w3.org/2000/svg';

function exercisesOf(catalog){
 if(Array.isArray(catalog))return catalog;
 return catalog&&Array.isArray(catalog.exercises)?catalog.exercises:[];
}
function setCount(sets){
 if(Array.isArray(sets))return sets.length;
 return Number.isInteger(sets)&&sets>0?sets:0;
}
function listOf(m,g){return m&&Array.isArray(m[g])?m[g]:[]}
function hasMuscles(ex){return !!(ex&&ex.muscles&&typeof ex.muscles==='object')}

function resultsFor(catalog,regionId){
 const out={primary:[],assisting:[],stretching:[],primarySetCount:0};
 if(typeof regionId!=='string'||!regionId)return out;
 for(const ex of exercisesOf(catalog)){
  if(!hasMuscles(ex))continue;
  const group=GROUPS.find(g=>listOf(ex.muscles,g).includes(regionId));
  if(!group)continue;
  const sets=setCount(ex.sets);
  out[group].push({id:String(ex.id),title:String(ex.title==null?ex.id:ex.title),sets});
  if(group==='primary')out.primarySetCount+=sets;
 }
 return out;
}

function mount(rootEl,store,catalog,options){
 if(!rootEl||!rootEl.ownerDocument)throw new TypeError('HevyMap.mount needs a root element');
 if(!store||typeof store.get!=='function'||typeof store.set!=='function'||typeof store.on!=='function')
  throw new TypeError('HevyMap.mount needs a HevyState store');
 const doc=rootEl.ownerDocument,opts=Object.assign({results:false},options||{});
 let data=catalog,alive=true;
 const offs=[],nodes=[];
 const el=(tag,attrs,text)=>{
  const n=doc.createElement(tag);
  for(const k in attrs||{})n.setAttribute(k,attrs[k]);
  if(text!=null)n.textContent=text;
  return n;
 };
 const svgEl=(tag,attrs)=>{
  const n=doc.createElementNS(SVGNS,tag);
  for(const k in attrs)n.setAttribute(k,attrs[k]);
  return n;
 };
 const listen=(n,type,fn)=>{n.addEventListener(type,fn);offs.push(()=>n.removeEventListener(type,fn))};
 const show=(n,on)=>{if(on)n.removeAttribute('hidden');else n.setAttribute('hidden','')};
 const clear=n=>{while(n.firstChild)n.removeChild(n.firstChild)};
 const filter=()=>{const f=(store.get()||{}).filter||{};return {regionId:f.regionId||null,side:f.side==='back'?'back':'front'}};

 // Header: side toggle and clear action.
 const head=el('div',{class:'bm-head'});
 const toggle=el('div',{class:'bm-sides',role:'group','aria-label':'Body side'});
 const sideBtn={};
 for(const side of ['front','back']){
  const b=el('button',{type:'button',class:'bm-side','data-side':side,'aria-pressed':'false'},side==='front'?'Front':'Back');
  sideBtn[side]=b;toggle.appendChild(b);
  listen(b,'click',()=>{if(filter().side!==side)store.set({filter:{side}},'map')});
 }
 const clearBtn=el('button',{type:'button',class:'bm-clear','aria-label':'Clear muscle filter'},'Clear');
 listen(clearBtn,'click',()=>{if(filter().regionId)store.set({filter:{regionId:null}},'map')});
 head.appendChild(toggle);head.appendChild(clearBtn);

 // Figures: one inline SVG per side, drawn from the anatomy outlines. Pointer shortcut only; the
 // accessible controls are the region buttons below, which are at least 44 px tall.
 const figure=el('div',{class:'bm-figure'});
 const svgs={},paths={};
 for(const side of ['front','back']){
  const a=ANATOMY&&ANATOMY[side];
  const svg=svgEl('svg',{class:'bm-svg','data-side':side,viewBox:'0 0 '+(ANATOMY?ANATOMY.w:100)+' '+(ANATOMY?ANATOMY.h:220),
   'aria-hidden':'true',focusable:'false',preserveAspectRatio:'xMidYMid meet'});
  paths[side]={};
  if(a){
   svg.appendChild(svgEl('path',{class:'bm-body',d:a.body}));
   if(a.gear)svg.appendChild(svgEl('path',{class:'bm-gear',d:a.gear}));
   const hits=svgEl('g',{class:'bm-hits'}),fills=svgEl('g',{class:'bm-regions'});
   for(const id of Object.keys(a.regions)){
    const live=SIDES[side].includes(id);
    if(live)hits.appendChild(svgEl('path',{class:'bm-hit','data-region':id,d:a.regions[id]}));
    const p=svgEl('path',{class:live?'bm-region':'bm-region bm-static','data-region':id,d:a.regions[id]});
    if(live)paths[side][id]=p;
    fills.appendChild(p);
   }
   svg.appendChild(hits);svg.appendChild(fills);
   if(a.seams)svg.appendChild(svgEl('path',{class:'bm-seams',d:a.seams}));
  }
  listen(svg,'click',e=>{
   const t=e&&e.target,id=t&&t.getAttribute&&t.getAttribute('data-region');
   if(id&&SIDES[side].includes(id))pick(id,side);
  });
  svgs[side]=svg;figure.appendChild(svg);
 }

 // Region buttons: the keyboard and screen-reader path, also the guaranteed 44 px targets.
 const chips=el('div',{class:'bm-chips',role:'group'});
 // A held Enter clicks again on every repeat, which would flip the filter each time, so repeats are ignored; one press toggles once.
 listen(chips,'keydown',e=>{if(e&&e.repeat&&e.key==='Enter'&&typeof e.preventDefault==='function')e.preventDefault()});
 const chipBtn={front:{},back:{}};
 for(const side of ['front','back'])for(const id of SIDES[side]){
  const b=el('button',{type:'button',class:'bm-chip','data-region':id,'data-side':side,'aria-pressed':'false'},LABEL[id]);
  chipBtn[side][id]=b;chips.appendChild(b);
  listen(b,'click',()=>pick(id,side));
  const ring=on=>()=>{const p=paths[side][id];if(p)p.setAttribute('class','bm-region'+(on?' bm-focus':'')+(filter().regionId===id?' bm-on':''))};
  listen(b,'focus',ring(true));listen(b,'blur',ring(false));
 }

 const results=el('div',{class:'bm-results','aria-live':'polite'});
 for(const n of [head,figure,chips,results])if(n!==results||opts.results){rootEl.appendChild(n);nodes.push(n)}

 function pick(id,side){
  const f=filter();
  if(f.regionId===id)store.set({filter:{regionId:null}},'map');
  // The list shows the lifts for the chosen muscle, so choosing one opens it. Clearing leaves the list as it is.
  else store.set({filter:{regionId:id,side},listOpen:true},'map');
 }

 function renderResults(regionId){
  if(!opts.results)return;
  clear(results);
  if(!regionId){results.appendChild(el('p',{class:'bm-hint'},'Tap a muscle to see the lifts that trained it.'));return}
  const r=resultsFor(data,regionId);
  const known=exercisesOf(data).some(hasMuscles);
  const title=el('p',{class:'bm-title'});
  title.appendChild(el('strong',null,LABEL[regionId]||regionId));
  title.appendChild(doc.createTextNode(' · '+r.primarySetCount+' primary '+(r.primarySetCount===1?'set':'sets')));
  results.appendChild(title);
  if(!known){results.appendChild(el('p',{class:'bm-hint'},'Muscle data is unavailable for this workout.'));return}
  let any=false;
  for(const g of GROUPS){
   if(!r[g].length)continue;
   any=true;
   const sets=r[g].reduce((s,x)=>s+x.sets,0);
   const sec=el('section',{class:'bm-group','data-group':g});
   sec.appendChild(el('h3',null,GROUP_LABEL[g]+' · '+sets+' '+(sets===1?'set':'sets')));
   const ul=el('ul');
   r[g].forEach((x,i)=>{
    const li=el('li'),b=el('button',{type:'button',class:'bm-lift','data-id':x.id,'data-index':String(i)});
    b.appendChild(el('span',{class:'bm-sets'},x.sets+'×'));
    b.appendChild(el('span',{class:'bm-name'},x.title));
    listen(b,'click',()=>{
     store.set({exerciseId:x.id},'map');
     if(typeof doc.defaultView==='object'&&doc.defaultView&&typeof doc.defaultView.CustomEvent==='function')
      rootEl.dispatchEvent(new doc.defaultView.CustomEvent('hevymap:exercise',{bubbles:true,detail:{id:x.id,group:g}}));
    });
    li.appendChild(b);ul.appendChild(li);
   });
   sec.appendChild(ul);results.appendChild(sec);
  }
  if(!any)results.appendChild(el('p',{class:'bm-hint'},'No lifts in this workout trained this muscle.'));
 }

 function sync(){
  if(!alive)return;
  const {regionId,side}=filter();
  for(const s of ['front','back']){
   const on=s===side;
   sideBtn[s].setAttribute('aria-pressed',String(on));
   show(svgs[s],on);
   for(const id of SIDES[s]){
    const pressed=regionId===id;
    const b=chipBtn[s][id];
    b.setAttribute('aria-pressed',String(pressed));
    show(b,on);
    const p=paths[s][id];
    if(p)p.setAttribute('class','bm-region'+(pressed?' bm-on':''));
   }
  }
  chips.setAttribute('aria-label',(side==='front'?'Front':'Back')+' muscles. Filter lifts by muscle');
  if(regionId)clearBtn.removeAttribute('disabled');else clearBtn.setAttribute('disabled','');
  rootEl.setAttribute('data-side',side);
  if(regionId)rootEl.setAttribute('data-region',regionId);else rootEl.removeAttribute('data-region');
  renderResults(regionId);
 }

 const off=store.on('filter',d=>{
  // A region chosen elsewhere (list, history) that is not drawn on the current side flips the side.
  if(d&&d.source!=='map'&&d.regionId&&!SIDES[d.side==='back'?'back':'front'].includes(d.regionId)){
   const other=d.side==='back'?'front':'back';
   if(SIDES[other].includes(d.regionId)){store.set({filter:{side:other}},'map');return}
  }
  sync();
 });
 if(typeof off==='function')offs.push(off);
 sync();

 return {
  destroy(){
   if(!alive)return;
   alive=false;
   while(offs.length){try{offs.pop()()}catch(e){}}
   for(const n of nodes)if(n.parentNode===rootEl)rootEl.removeChild(n);
   rootEl.removeAttribute('data-side');rootEl.removeAttribute('data-region');
  },
  setCatalog(next){data=next;sync()}
 };
}

// All selectors are scoped to .bodymap. The :is() prefix carries ID weight so these rules win over
// the page-wide "#lift-replay button" reset whether or not the map sits inside that root.
const S=':is(#lift-replay,html) .bodymap';
const css=[
 S+'{--bm-ink:#f5f8ff;--bm-mute:#a0b2c8;--bm-sky:#55bbff;--bm-hi:#39b8ff;--bm-panel:#101e32;display:block;padding:12px clamp(14px,5cqw,26px) 16px;background:#030c1b;color:var(--bm-ink);font:15px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}',
 S+' *{box-sizing:border-box}',
 S+' [hidden]{display:none!important}',
 S+' button{font:inherit;color:inherit;margin:0;border:none;appearance:none;-webkit-appearance:none;touch-action:manipulation;-webkit-tap-highlight-color:transparent;cursor:pointer}',
 S+' button:focus-visible{outline:2px solid #72c5ff;outline-offset:2px}',
 S+' .bm-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
 S+' .bm-sides{display:grid;grid-template-columns:1fr 1fr;padding:3px;background:var(--bm-panel);border-radius:15px;min-width:0;flex:0 1 200px}',
 S+' .bm-side{display:flex;align-items:center;justify-content:center;min-height:44px;padding:0 12px;border-radius:12px;background:none;color:#b4c4d8;font-size:14px;font-weight:540}',
 S+' .bm-side[aria-pressed=true]{background:#233b56;color:#f4faff}',
 S+' .bm-clear{display:flex;align-items:center;justify-content:center;min-height:44px;min-width:64px;padding:0 12px;border-radius:13px;background:none;color:var(--bm-sky);font-size:14px;font-weight:550}',
 S+' .bm-clear:disabled{color:#4b6178;cursor:default}',
 S+' .bm-figure{display:flex;justify-content:center;margin:10px 0 6px}',
 S+' .bm-svg{display:block;height:clamp(220px,78vw,330px);width:auto;max-width:100%;overflow:visible;touch-action:manipulation;-webkit-user-select:none;user-select:none}',
 S+' .bm-body{fill:#4a576c}',
 S+' .bm-gear{fill:#1b2a40}',
 S+' .bm-region{fill:#a7b0bd;stroke:#030c1b;stroke-width:.9;stroke-linejoin:round;cursor:pointer;transition:fill .15s}',
 S+' .bm-static{fill:#8a95a5;cursor:default;pointer-events:none}',
 S+' .bm-region.bm-on{fill:var(--bm-hi)}',
 S+' .bm-region.bm-focus{stroke:#72c5ff;stroke-width:2.4}',
 S+' .bm-hit{fill:none;stroke:transparent;stroke-width:12;stroke-linejoin:round;pointer-events:stroke;cursor:pointer}',
 S+' .bm-seams{fill:none;stroke:#2b3a50;stroke-width:.6;stroke-opacity:.55;pointer-events:none}',
 '@media (hover:hover){'+S+' .bm-region:not(.bm-static):not(.bm-on):hover{fill:#c9d0da}}',
 S+' .bm-chips{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:6px;margin-top:4px}',
 S+' .bm-chip{display:flex;align-items:center;justify-content:center;min-height:44px;padding:4px 6px;border-radius:12px;background:var(--bm-panel);color:#c8d4e3;font-size:14px;font-weight:540;text-align:center;line-height:1.15}',
 S+' .bm-chip[aria-pressed=true]{background:#123a5c;color:#bfe6ff;box-shadow:inset 0 0 0 1.5px var(--bm-hi)}',
 S+' .bm-results{margin-top:12px;border-top:1px solid #1a2a41;padding-top:8px}',
 S+' .bm-title{margin:4px 0 6px;color:var(--bm-mute);font-size:14px}',
 S+' .bm-title strong{color:var(--bm-sky);font-weight:620}',
 S+' .bm-hint{margin:6px 0;color:var(--bm-mute);font-size:14px}',
 S+' .bm-group{margin-top:8px}',
 S+' .bm-group h3{margin:0 0 2px;color:var(--bm-mute);font-size:12px;font-weight:570;letter-spacing:1.05px;text-transform:uppercase}',
 S+' .bm-group[data-group=primary] h3{color:var(--bm-sky)}',
 S+' .bm-group ul{list-style:none;margin:0;padding:0}',
 S+' .bm-lift{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 4px;background:none;text-align:left;border-radius:10px;font-size:15px;font-weight:550}',
 S+' .bm-sets{flex:none;min-width:2.2em;color:var(--bm-sky);font-variant-numeric:tabular-nums}',
 S+' .bm-group:not([data-group=primary]) .bm-sets{color:var(--bm-mute)}',
 S+' .bm-name{min-width:0;overflow-wrap:anywhere}',
 '@media (prefers-reduced-motion:reduce){'+S+' .bm-region{transition:none}}'
].join('\n');

return {mount,resultsFor,css,REGIONS:REGIONS.map(r=>Object.assign({},r)),SIDES:{front:SIDES.front.slice(),back:SIDES.back.slice()}};
})();
if(typeof module==='object'&&module&&module.exports)module.exports=HevyMap;
