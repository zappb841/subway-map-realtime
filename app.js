////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// VARIÁVEIS
////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

//map
const refreshtime = 30000; //30 segundos
const svgFile = 'SubwayMapV4.svg';

let svgElement = null
let refresh = null;

//search
let route = null;
let direction = null;




////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// TUDO
////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

document.addEventListener('DOMContentLoaded', async function () {
  await loadMap();
  await tooltip();
  await refreshTrains();
  autorefresh();
  searchBox();
});




////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// MAPA
////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

//loads the SVG map
async function loadMap() {
  const response = await fetch(svgFile);
  const svgText  = await response.text();

  //insert the SVG directly into the page through html
  const container = document.getElementById('map-container');
  container.innerHTML = svgText;

  svgElement = container.querySelector('svg');
  svgElement.setAttribute('preserveAspectRatio', 'xMidYMid meet');
                                              //  xMidYMid: centers the SVG horizontally and vertically
                                              //  meet: scale the SVG while keeping the aspect ratio
}


//asks the server for the latest train positions, then updates the map
async function refreshTrains() {
  try {
    const response = await fetch('/api/trains');
    const data = await response.json();

    updateMap(data.trains);

  } catch (error) {
    console.error('Could not fetch train data:', error.message);
  }
}


function updateMap(trains) {
  if (!svgElement) return;

  //turn off all blinking stops from the previous update
  const allBlinking = svgElement.querySelectorAll('.at-station');
  for (const element of allBlinking) {
    element.classList.remove('at-station');
  }

  //lookup which stops have a train stopped at them
  const stoppedAtStops = {};
  for (const train of trains) {

    //skip trains i don't have a stop ID for
    if (!train.stopIdBase) continue;

    //only care about trains that are at the platform (status 1)
    if (train.currentStatus !== 1) continue;

    const key = train.routeId + '-' + train.stopIdBase; //matches the MTA name to the SVG layer name
    stoppedAtStops[key] = true;
  }

  //for each stopped train, find its SVG element and light it up
  for (const key in stoppedAtStops) {

    //convert the key into the SVG element ID that Illustrator created
    const svgId  = renameLayers(key);
    const stopEl = findStop(svgId, key);

    if (!stopEl) continue; //if this stop isn't in the SVG yet, skip it

    //add at-station class to the element
    stopEl.classList.add('at-station');

    stopEl.style.animationDelay = (Math.random()).toFixed(3) + 's';
  }
}

//converts MTA's route-stop key into an SVG element ID.
function renameLayers(key) {
  //replace the - with _-_ to match Illustrator's format
  const putUnderscores = key.replace('-', '_-_');

  // SVG IDs can't start with a number, so a "_" is added to the front _1-101
  const numStart = key[0] >= '0' && key[0] <= '9';
  if (numStart) {
    return '_' + putUnderscores;
  }

  return putUnderscores;
}


function findStop(primaryId, key) {
  const element = svgElement.getElementById(primaryId);
  if (element) return element;

  if (key[0] >= '0' && key[0] <= '9') {
    return svgElement.getElementById('_' + key);
  }

  return null;
}

//on click, show the stop name in a tooltip
async function tooltip() {
  const response = await fetch('stops-data.json');
  const data = await response.json();

  const stopNames = {};
  for (const route in data) {
    for (const stop of data[route]) {
      stopNames[stop.id] = stop.name;
    }
  }

  const tooltip = document.createElement('div');
  tooltip.id = 'tooltip';
  document.body.appendChild(tooltip);

  let timer = null;

  const stops = svgElement.querySelectorAll('circle[id*="_-_"]');
  for (const stop of stops) {
    stop.style.cursor = 'pointer';
    stop.addEventListener('click', function (event) {
      const stopId = stop.id.split('_-_')[1];
      tooltip.textContent = stopNames[stopId] || stopId;
      tooltip.style.left = (event.pageX - 40) + 'px';
      tooltip.style.top  = (event.pageY - 40) + 'px';
      tooltip.style.display = 'block';

      //reset timer if another stop is clicked
      clearTimeout(timer);

      //hide after 2 seconds
      timer = setTimeout(function () {
        tooltip.style.display = 'none';
      }, 2000);
    });
  }
}


function autorefresh() {
  clearTimeout(refresh);

  refresh = setTimeout(async function () {
    await refreshTrains();
    autorefresh();
  }, refreshtime);
}




////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// PESQUISA
////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

function searchBox() {
  
  //when cliking a train line button, save the selection and load stations
  const lineButtons = document.querySelectorAll('.line');
  
  for (const button of lineButtons) {
    button.addEventListener('click', async function () {
      
      //remove "selected" from all other line buttons
      for (const i of lineButtons) {
        i.classList.remove('selected');
      }
      
      //mark as selected
      button.classList.add('selected');

      //save route
      route = button.getAttribute('route');

      //load the station list
      await loadStations(route);
      clearResults();
    });
  }

  const directionButtons = document.querySelectorAll('.direction');
  
  for (const button of directionButtons) {
    button.addEventListener('click', function () {

      //remove selection from the other button
      for (const b of directionButtons) {
        b.classList.remove('selected');
      }
      
      //add selected to the one just clicked
      button.classList.add('selected');
      direction = button.dataset.dir;
      clearResults();
    });
  }

  //search button
  const searchButton = document.getElementById('search');
  searchButton.addEventListener('click', runSearch);
}


// load stations to the selection
// when a line is selected, ask the server for that line's stations

async function loadStations(route) {
  const dropdown = document.getElementById('station');

  try {
    const response = await fetch('/api/stops?route=' + route);
    const data = await response.json();

    //clear the dropdown
    dropdown.innerHTML = '<option value="">pick a station</option>';

    //add one option for each station
    for (const stop of data.stops) {
      const option = document.createElement('option');
      option.value = stop.id;
      option.textContent = stop.name;

      //this is what acctually puts the option inside the dropdown
      dropdown.appendChild(option); 
    }

  } catch (error) {
    console.error('Could not load stations:', error.message);
    dropdown.innerHTML = '<option value="">Error loading stations</option>';
  }
}

//runs search
async function runSearch() {
  const stopId = document.getElementById('station').value;
  const stationName = document.getElementById('station').selectedOptions[0].text;

  try {
    // ask the server for upcoming arrivals
    const url = '/api/arrivals?route=' + route + '&stopId=' + stopId + '&direction=' + direction;
    const response = await fetch(url);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Server error');
    }

    // if no upcoming trains were found
    if (data.arrivals.length === 0) {
      showResults('<p class="no-arrivals">No upcoming trains found.<br>Try again in a moment.</p>');
      return;
    }

    let resultsHTML = '';
    for (let i = 0; i < data.arrivals.length; i++) {
      const minutes = data.arrivals[i];

      let label;
      if (i === 0) {
        label = 'Next';
      } else {
        label = '2nd';
      }

      // show "Now" if the train is 0 minutes away
      let timeHTML;
      if (minutes === 0) {
        timeHTML = '<span class="now">Now</span>';
      } else {
        timeHTML = '<span class="time">' + minutes + '</span><span class="min"> min</span>';
      }

      resultsHTML += '<div class="arrival-row">' +
        '<span class="arrival-label">' + label + ' · ' + route + ' train</span>' +
        '<span class="arrival-eta">' + timeHTML + '</span>' +
        '</div>';
    }

    showResults(resultsHTML);

  } catch (error) {
    showResults('<p class="no-arrivals">Something went wrong: Missing line, direction, or station</p>');
  }
}

function showResults(html) {
  document.getElementById('results').innerHTML = html;
}

function clearResults() {
  document.getElementById('results').innerHTML = '';
}
